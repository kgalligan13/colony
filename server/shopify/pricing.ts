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

/** Clamp a proposed price to the weekly band (±25% of the price a week ago) and the floor. Returns null when no change is allowed or needed. */
export function clampPrice(oldPrice: number, proposed: number, cost: number, s: ShopifySettings, weekBase: number = oldPrice): number | null {
  const lo = weekBase * (1 - MAX_WEEKLY_CHANGE_PCT / 100), hi = weekBase * (1 + MAX_WEEKLY_CHANGE_PCT / 100);
  let p = Math.min(hi, Math.max(lo, proposed));
  p = Math.max(p, floorPrice(cost, s.floor));
  p = Math.round(p * 100) / 100;
  return Math.abs(p - oldPrice) < 0.005 ? null : p;
}

/** The variant's price before its first change in the last 7 days (or the current price if it hasn't changed). */
export function weekBase(repo: Repo, productGid: string, variantGid: string, currentPrice: number, now = new Date()): number {
  const since = new Date(now.getTime() - 7 * 86400_000).toISOString();
  const first = repo.priceChangesSince(productGid, since).find(c => c.variantGid === variantGid);
  const base = first ? Number(first.oldPrice) : currentPrice;
  return base > 0 ? base : currentPrice;
}

/** How far a variant's price has moved in the last 7 days, in percent. */
export function weekChangePct(repo: Repo, productGid: string, variantGid: string, currentPrice: number, now = new Date()): number {
  const base = weekBase(repo, productGid, variantGid, currentPrice, now);
  return base > 0 ? (Math.abs(currentPrice - base) / base) * 100 : 0;
}

type Deps = { repo: Repo; bus: EventBus; shopify: Pick<ShopifyApi, 'setPrices'> };
type UndoDeps = { repo: Repo; bus: EventBus; shopify: Pick<ShopifyApi, 'setPrices' | 'getProduct'> };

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
    // One waiting price card per product: a newer suggestion doesn't pile up behind an old one.
    const waiting = repo.listProposals('pending').find(p => p.kind === 'price' && p.productGid === productGid);
    if (waiting) { bus.emit({ type: 'log', text: `A price change for "${productTitle}" is already waiting for your OK` }); return []; }
    repo.insertProposal({ kind: 'price', productGid, productTitle, before: usable.map(c => ({ variantId: c.variantId, price: c.oldPrice })), after: prices });
    bus.emit({ type: 'log', text: `Price change for "${productTitle}" is waiting for your OK (${reason})` });
    return [];
  }
  await deps.shopify.setPrices(productGid, prices);
  const rows = usable.map((c, i) => repo.getPriceChange(repo.addPriceChange({ productGid, variantGid: c.variantId, oldPrice: c.oldPrice, newPrice: prices[i].price, reason }))!);
  bus.emit({ type: 'log', text: `Changed ${rows.length} price${rows.length === 1 ? '' : 's'} on "${productTitle}" (${reason})` });
  return rows;
}

/** Puts back the price from before a change. Only the latest change for a variant can be undone, only if the live price
 * still matches it, and never below the floor. The undo is recorded as a price change of its own. */
export async function undoPriceChange(deps: UndoDeps, changeId: number): Promise<void> {
  const { repo, bus } = deps;
  const c = repo.getPriceChange(changeId);
  if (!c) throw new Error('That price change no longer exists');
  if (c.undone) throw new Error('Already undone');
  const later = repo.listPriceChanges(500).find(x => x.variantGid === c.variantGid && !x.undone && x.id > c.id);
  if (later) throw new Error('A newer price change for this item comes after this one; undo that one first');
  const product = await deps.shopify.getProduct(c.productGid);
  const v = product?.variants.find(x => x.id === c.variantGid);
  if (!product || !v) throw new Error('This product or option no longer exists in Shopify');
  if (Math.abs(Number(v.price) - Number(c.newPrice)) > 0.005) throw new Error(`The price was changed in Shopify since (now $${v.price}), so it wasn't undone`);
  const s = getSettings(repo).shopify;
  if (v.unitCost != null && Number(c.oldPrice) < floorPrice(v.unitCost, s.floor)) throw new Error(`$${c.oldPrice} is below your lowest allowed price for this item, so it wasn't put back`);
  await deps.shopify.setPrices(c.productGid, [{ variantId: c.variantGid, price: c.oldPrice }]);
  repo.markPriceChangeUndone(changeId);
  const row = repo.addPriceChange({ productGid: c.productGid, variantGid: c.variantGid, oldPrice: c.newPrice, newPrice: c.oldPrice, reason: 'undo' });
  repo.markPriceChangeUndone(row); // the undo itself is history, not something to undo again
  bus.emit({ type: 'log', text: `Undid a price change on "${product.title}": back to $${c.oldPrice}` });
}
