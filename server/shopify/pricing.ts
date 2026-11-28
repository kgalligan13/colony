import type { Repo } from '../repo';
import type { EventBus } from '../events';
import type { PriceChange, ShopifySettings } from '../types';
import { getSettings } from '../settings';
import type { ShopifyApi } from './client';

/** The only code path that changes Shopify prices. Guardrails: floor, ±25% per rolling week, missing cost → no change. */
export const MAX_WEEKLY_CHANGE_PCT = 25;

export function startingPrice(cost: number, multiplier: number): string {
  const x = cost * multiplier;
  let p = Math.ceil(x - 1e-9) - 0.01;
  if (p < x - 1e-9) p += 1;
  return p.toFixed(2);
}

export const floorPrice = (cost: number, floor: number): number => Math.round(cost * floor * 100) / 100;

export const needsDraft = (cost: number, s: ShopifySettings): boolean => floorPrice(cost, s.floor) > s.ceilingUsd;

/** Clamp a proposed price to the weekly limit and the floor. Returns null when no change is allowed or needed. */
export function clampPrice(oldPrice: number, proposed: number, cost: number, s: ShopifySettings, changedPctThisWeek: number): number | null {
  const remaining = MAX_WEEKLY_CHANGE_PCT - changedPctThisWeek;
  if (remaining <= 0) return null;
  const lo = oldPrice * (1 - remaining / 100), hi = oldPrice * (1 + remaining / 100);
  let p = Math.min(hi, Math.max(lo, proposed));
  p = Math.max(p, floorPrice(cost, s.floor));
  p = Math.round(p * 100) / 100;
  return Math.abs(p - oldPrice) < 0.005 ? null : p;
}

/** How far a variant's price has moved in the last 7 days, in percent, measured from the price before the first change. */
export function weekChangePct(repo: Repo, productGid: string, variantGid: string, currentPrice: number, now = new Date()): number {
  const since = new Date(now.getTime() - 7 * 86400_000).toISOString();
  const first = repo.priceChangesSince(productGid, since).find(c => c.variantGid === variantGid);
  if (!first) return 0;
  const base = Number(first.oldPrice);
  return base > 0 ? (Math.abs(currentPrice - base) / base) * 100 : 0;
}

type Deps = { repo: Repo; bus: EventBus; shopify: Pick<ShopifyApi, 'setPrices'> };

export async function applyPrices(deps: Deps, productGid: string,
  changes: { variantId: string; cost: number | null; oldPrice: string; newPrice: number }[], reason: string, productTitle = productGid): Promise<PriceChange[]> {
  const { repo, bus } = deps;
  const usable = changes.filter(c => {
    if (c.cost == null) { bus.emit({ type: 'log', text: `Left the price alone: no cost for ${c.variantId} on "${productTitle}"` }); return false; }
    return true;
  });
  if (!usable.length) return [];
  const prices = usable.map(c => ({ variantId: c.variantId, price: c.newPrice.toFixed(2) }));
  if (!getSettings(repo).shopify.autoPricing) {
    repo.insertProposal({ kind: 'price', productGid, productTitle, before: usable.map(c => ({ variantId: c.variantId, price: c.oldPrice })), after: prices });
    bus.emit({ type: 'log', text: `Price change for "${productTitle}" is waiting for your OK (${reason})` });
    return [];
  }
  await deps.shopify.setPrices(productGid, prices);
  const rows = usable.map((c, i) => repo.getPriceChange(repo.addPriceChange({ productGid, variantGid: c.variantId, oldPrice: c.oldPrice, newPrice: prices[i].price, reason }))!);
  bus.emit({ type: 'log', text: `Changed ${rows.length} price${rows.length === 1 ? '' : 's'} on "${productTitle}" (${reason})` });
  return rows;
}

export async function undoPriceChange(deps: Deps, changeId: number): Promise<void> {
  const c = deps.repo.getPriceChange(changeId);
  if (!c) throw new Error('That price change no longer exists');
  if (c.undone) throw new Error('Already undone');
  await deps.shopify.setPrices(c.productGid, [{ variantId: c.variantGid, price: c.oldPrice }]);
  deps.repo.markPriceChangeUndone(changeId);
  deps.bus.emit({ type: 'log', text: `Undid a price change: back to $${c.oldPrice}` });
}
