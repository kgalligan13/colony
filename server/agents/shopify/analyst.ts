import { z } from 'zod';
import type { Llm } from '../../llm/client';
import type { ShopifySettings } from '../../types';
import type { ShopOrder, ShopProduct, ShopifyApi } from '../../shopify/client';
import { systemPrompt, shopOf, type ShopRef } from '../prompts';

export interface WeeklyReport {
  week: string; orders7: number; revenue7: number; profit7: number; orders28: number; revenue28: number;
  best: { title: string; units: number }[]; noSales28: string[]; suggestions: string[];
  units7: Record<string, number>; units28: Record<string, number>; missingCostItems: number;
}
export const NO_ORDERS_SUGGESTION = 'No orders yet, so there is nothing to analyze. Focus on getting visitors.';

export function isoWeek(d: Date): string {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day); // Thursday of this week decides the year
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((t.getTime() - yearStart.getTime()) / 86400_000 + 1) / 7);
  return `${t.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

const cents = (x: number) => Math.round(x * 100) / 100;

/** Cost as a share of price for a product, from variants that have a cost. null when none do. */
function costRatio(p: ShopProduct | undefined): number | null {
  const known = (p?.variants ?? []).filter(v => v.unitCost != null && Number(v.price) > 0);
  if (!known.length) return null;
  return known.reduce((s, v) => s + v.unitCost! / Number(v.price), 0) / known.length;
}

export function computeReport(orders7: ShopOrder[], orders28: ShopOrder[], products: ShopProduct[], s: ShopifySettings, week: string): Omit<WeeklyReport, 'suggestions'> {
  const byId = new Map(products.map(p => [p.id, p]));
  const units = (orders: ShopOrder[]) => {
    const u: Record<string, number> = {};
    for (const o of orders) for (const l of o.lines) u[l.productGid] = (u[l.productGid] ?? 0) + l.quantity;
    return u;
  };
  const revenue = (orders: ShopOrder[]) => cents(orders.reduce((x, o) => x + o.totalUsd, 0));
  let cost7 = 0, missingCostItems = 0;
  for (const o of orders7) for (const l of o.lines) {
    const r = costRatio(byId.get(l.productGid));
    if (r == null) missingCostItems += l.quantity; else cost7 += r * l.unitPriceUsd * l.quantity;
  }
  const revenue7 = revenue(orders7);
  const profit7 = cents(revenue7 - cost7 - orders7.length * s.feeFixedUsd - revenue7 * s.feePct / 100);
  const units28 = units(orders28);
  const rev28: Record<string, number> = {};
  for (const o of orders28) for (const l of o.lines) rev28[l.productGid] = (rev28[l.productGid] ?? 0) + l.quantity * l.unitPriceUsd;
  const best = Object.entries(units28).sort((a, b) => b[1] - a[1] || (rev28[b[0]] ?? 0) - (rev28[a[0]] ?? 0)).slice(0, 3)
    .map(([gid, n]) => ({ title: byId.get(gid)?.title ?? gid, units: n }));
  const noSales28 = products.filter(p => p.status === 'ACTIVE' && !units28[p.id]).map(p => p.title);
  return { week, orders7: orders7.length, revenue7, profit7, orders28: orders28.length, revenue28: revenue(orders28), best, noSales28,
    units7: units(orders7), units28, missingCostItems };
}

export async function weeklyReport(llm: Llm, shopify: Pick<ShopifyApi, 'ordersSince' | 'allProducts'>, s: ShopifySettings, instructions: string[], shopName: string | ShopRef, now = new Date()): Promise<WeeklyReport> {
  const d7 = new Date(now.getTime() - 7 * 86400_000).toISOString();
  const orders28 = await shopify.ordersSince(new Date(now.getTime() - 28 * 86400_000).toISOString());
  const orders7 = orders28.filter(o => o.createdAt >= d7);
  const products = await shopify.allProducts();
  const base = computeReport(orders7, orders28, products, s, isoWeek(now));
  if (!base.orders28) return { ...base, suggestions: [NO_ORDERS_SUGGESTION] };
  const { parsed } = await llm.run({
    agent: 'analyst', system: systemPrompt('analyst', instructions, 'shopify', shopName), schema: z.object({ suggestions: z.array(z.string()) }),
    messages: [{ role: 'user', content: `This week's numbers (do not invent others):
Last 7 days: ${base.orders7} orders, $${base.revenue7.toFixed(2)} revenue, about $${base.profit7.toFixed(2)} profit.
Last 28 days: ${base.orders28} orders, $${base.revenue28.toFixed(2)} revenue.
Best sellers (28 days): ${base.best.map(b => `${b.title} (${b.units})`).join(', ') || 'none'}
No sales in 28 days: ${base.noSales28.join(', ') || 'none'}
Write exactly 3 short, concrete suggestions for next week.` }],
  });
  const suggestions = parsed!.suggestions.slice(0, 3);
  if (base.missingCostItems) suggestions.push(`Profit is an estimate: cost missing for ${base.missingCostItems} item${base.missingCostItems === 1 ? '' : 's'}.`);
  return { ...base, suggestions };
}

/** Sales-based price nudges; the pipeline passes each factor through clampPrice before anything changes. */
export function repricingPlan(report: Pick<WeeklyReport, 'units7' | 'units28'>, products: ShopProduct[], now = new Date()): { productGid: string; factor: number; reason: string }[] {
  const out: { productGid: string; factor: number; reason: string }[] = [];
  for (const p of products) {
    if (p.status !== 'ACTIVE') continue;
    const ageDays = (now.getTime() - new Date(p.createdAt).getTime()) / 86400_000;
    if (ageDays < 14) continue;
    if ((report.units7[p.id] ?? 0) >= 3) out.push({ productGid: p.id, factor: 1.1, reason: 'selling well' });
    else if (!report.units28[p.id]) out.push({ productGid: p.id, factor: 0.9, reason: 'no sales in 28 days' });
  }
  return out;
}
