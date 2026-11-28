import { test, expect } from 'vitest';
import { isoWeek, computeReport, weeklyReport, repricingPlan, NO_ORDERS_SUGGESTION } from '../../../server/agents/shopify/analyst';
import { DEFAULT_SHOPIFY } from '../../../server/settings';
import { fakeLlm } from '../fakeLlm';
import type { ShopOrder, ShopProduct } from '../../../server/shopify/client';

const prod = (id: string, title: string, price: string, cost: number | null, createdAt = '2026-10-01T00:00:00Z'): ShopProduct => ({ id, title, handle: id, status: 'ACTIVE', createdAt,
  productType: '', tags: [], descriptionHtml: '', seoTitle: null, seoDescription: null, options: [], variants: [{ id: id + 'v', title: 'x', price, unitCost: cost }], imageUrls: [] });
const order = (name: string, createdAt: string, lines: [string, number, number][]): ShopOrder => ({ name, createdAt, fulfillmentStatus: 'FULFILLED', tracking: [],
  totalUsd: lines.reduce((s, [, q, p]) => s + q * p, 0), lines: lines.map(([g, q, p]) => ({ productGid: g, title: g, quantity: q, unitPriceUsd: p })) });

const products = [prod('bed', 'Bed', '40.00', 16), prod('bowl', 'Bowl', '25.00', 10), prod('mat', 'Mat', '36.99', null)];

test('iso week', () => {
  expect(isoWeek(new Date(2026, 10, 30))).toBe('2026-W49');
  expect(isoWeek(new Date(2026, 10, 28))).toBe('2026-W48');
});

test('computeReport sums revenue and profit with fees', () => {
  const o7 = [order('#1', '2026-11-27T00:00:00Z', [['bed', 1, 40], ['bowl', 2, 25]])];
  const o28 = [...o7, order('#0', '2026-11-10T00:00:00Z', [['bed', 1, 40]])];
  const r = computeReport(o7, o28, products, DEFAULT_SHOPIFY, '2026-W48');
  // revenue 90; cost: bed 16 + bowl 2×10 = 36; fees: 0.30 + 3% of 90 = 3.00 → profit 90 − 36 − 3.00 = 51.00
  expect(r.revenue7).toBe(90);
  expect(r.profit7).toBe(51);
  expect(r.orders7).toBe(1);
  expect(r.orders28).toBe(2);
  expect(r.revenue28).toBe(130);
  expect(r.best[0]).toEqual({ title: 'Bed', units: 2 });
  expect(r.noSales28).toEqual(['Mat']);
  expect(r.units7).toEqual({ bed: 1, bowl: 2 });
});

test('no orders: plain suggestion and no model call', async () => {
  const { llm, calls } = fakeLlm([]);
  const shopify: any = { ordersSince: async () => [], allProducts: async () => products };
  const r = await weeklyReport(llm, shopify, DEFAULT_SHOPIFY, [], 'PawsEase', new Date('2026-11-28T12:00:00Z'));
  expect(r.suggestions).toEqual([NO_ORDERS_SUGGESTION]);
  expect(calls).toHaveLength(0);
});

test('with orders, the model writes suggestions and missing costs are noted', async () => {
  const { llm } = fakeLlm([{ suggestions: ['Push the bed on Pinterest.'] }]);
  const shopify: any = { ordersSince: async () => [order('#1', '2026-11-27T00:00:00Z', [['mat', 1, 36.99]])], allProducts: async () => products };
  const r = await weeklyReport(llm, shopify, DEFAULT_SHOPIFY, [], 'PawsEase', new Date('2026-11-28T12:00:00Z'));
  expect(r.suggestions[0]).toBe('Push the bed on Pinterest.');
  expect(r.suggestions.some(s => s.includes('cost missing for 1 item'))).toBe(true);
});

test('repricing plan: lower for no sales, raise for strong sales, skip young products', () => {
  const now = new Date('2026-11-28T12:00:00Z');
  const ps = [prod('a', 'A', '30.00', 10), prod('b', 'B', '30.00', 10), prod('c', 'C', '30.00', 10), prod('d', 'D', '30.00', 10, '2026-11-20T00:00:00Z')];
  const report: any = { units7: { b: 3 }, units28: { b: 5, c: 1 } };
  expect(repricingPlan(report, ps, now)).toEqual([
    { productGid: 'a', factor: 0.9, reason: 'no sales in 28 days' },
    { productGid: 'b', factor: 1.1, reason: 'selling well' },
  ]);
});
