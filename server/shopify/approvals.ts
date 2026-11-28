import type { Repo } from '../repo';
import type { EventBus } from '../events';
import type { ShopifyProposal } from '../types';
import { getSettings } from '../settings';
import type { CleanupChange, ShopProduct, ShopifyApi } from './client';
import { applyPrices, floorPrice, startingPrice } from './pricing';

export const MARKER_TAG = 'pawsease-cleaned';
type Deps = { repo: Repo; bus: EventBus; shopify: Pick<ShopifyApi, 'getProduct' | 'applyCleanup' | 'setPrices' | 'setStatus' | 'addTags'> };
const inFlight = new Set<number>();

function pending(repo: Repo, id: number): ShopifyProposal {
  const p = repo.getProposal(id);
  if (!p) throw new Error('That proposal no longer exists');
  if (p.status !== 'pending') throw new Error('This draft was already handled');
  return p;
}

/** The owner's yes for a Shopify change. The only path (besides pricing.ts) that writes to the store. */
export async function approveProposal(deps: Deps, id: number): Promise<ShopifyProposal> {
  const { repo, bus } = deps;
  const p = pending(repo, id);
  if (inFlight.has(id)) throw new Error('This draft is already being approved');
  inFlight.add(id);
  try {
    if (p.kind === 'cleanup') await applyCleanupProposal(deps, p);
    else if (p.kind === 'draft') await deps.shopify.setStatus(p.productGid, 'DRAFT');
    else await applyPriceProposal(deps, p);
    repo.updateProposal(id, { status: 'approved', error: null });
    bus.emit({ type: 'draft_resolved', draftId: id, decision: 'approved', store: 'shopify' });
    bus.emit({ type: 'log', text: p.kind === 'draft' ? `"${p.productTitle}" is now hidden (draft)` : `Updated "${p.productTitle}" in Shopify` });
    return repo.getProposal(id)!;
  } catch (e) {
    const msg = (e as Error).message;
    repo.updateProposal(id, e instanceof StaleProposalError ? { status: 'failed', error: msg } : { error: msg });
    if (e instanceof StaleProposalError) bus.emit({ type: 'draft_resolved', draftId: id, decision: 'sent_back', store: 'shopify' });
    bus.emit({ type: 'log', text: `Couldn't update "${p.productTitle}": ${msg}` });
    bus.emit({ type: 'draft_ready', draftId: 0 }); // refresh the cards so the error shows
    throw e;
  } finally {
    inFlight.delete(id);
  }
}

async function applyCleanupProposal(deps: Deps, p: ShopifyProposal) {
  const before = p.before as ShopProduct;
  const change = p.after as CleanupChange;
  const current = await deps.shopify.getProduct(p.productGid);
  if (!current) throw new Error('This product no longer exists in Shopify');
  const ids = (x: ShopProduct) => x.options.map(o => o.id).sort().join(',');
  if (ids(current) !== ids(before)) throw new Error('This product changed in Shopify since the proposal; send it back to refresh');
  await deps.shopify.applyCleanup(p.productGid, change, []);
  // Starting price only ever raises a price: a product that already sells above it keeps its price (weekly pricing tunes it from sales).
  const s = getSettings(deps.repo).shopify;
  const changes = current.variants.flatMap((v): { variantId: string; cost: number | null; oldPrice: string; newPrice: number }[] => {
    if (v.unitCost == null) return [{ variantId: v.id, cost: null, oldPrice: v.price, newPrice: 0 }];
    const target = Number(startingPrice(v.unitCost, s.multiplier));
    return target > Number(v.price) + 0.005 ? [{ variantId: v.id, cost: v.unitCost, oldPrice: v.price, newPrice: target }] : [];
  });
  if (changes.length) await applyPrices(deps, p.productGid, changes, 'starting price', change.title);
  // Marked as tidied only once everything above worked.
  await deps.shopify.addTags(p.productGid, [MARKER_TAG]);
}

class StaleProposalError extends Error {}

async function applyPriceProposal(deps: Deps, p: ShopifyProposal) {
  const before = p.before as { variantId: string; price: string }[];
  const after = p.after as { variantId: string; price: string }[];
  const current = await deps.shopify.getProduct(p.productGid);
  if (!current) throw new StaleProposalError('This product no longer exists in Shopify');
  const s = getSettings(deps.repo).shopify;
  for (const b of before) {
    const v = current.variants.find(x => x.id === b.variantId);
    if (!v || Math.abs(Number(v.price) - Number(b.price)) > 0.005) throw new StaleProposalError('Prices changed since this was suggested, so it was dropped; a fresh suggestion comes with the next weekly check');
  }
  for (const a of after) {
    const v = current.variants.find(x => x.id === a.variantId)!;
    if (v?.unitCost != null && Number(a.price) < floorPrice(v.unitCost, s.floor)) throw new StaleProposalError('This price is now below your lowest allowed price, so it was dropped');
  }
  await deps.shopify.setPrices(p.productGid, after);
  for (const a of after) deps.repo.addPriceChange({ productGid: p.productGid, variantGid: a.variantId, oldPrice: before.find(b => b.variantId === a.variantId)?.price ?? a.price, newPrice: a.price, reason: 'approved by you' });
}

/** "Keep it" on a hide card, or "No thanks" on a price card: the suggestion is dropped. */
export function dismissProposal(deps: { repo: Repo; bus: EventBus }, id: number): ShopifyProposal {
  const p = pending(deps.repo, id);
  if (inFlight.has(id)) throw new Error('This draft is being approved right now');
  deps.repo.updateProposal(id, { status: 'dismissed' });
  deps.bus.emit({ type: 'draft_resolved', draftId: id, decision: 'sent_back', store: 'shopify' });
  deps.bus.emit({ type: 'log', text: p.kind === 'draft' ? `Kept "${p.productTitle}" for sale` : `Dropped the suggested change for "${p.productTitle}"` });
  return deps.repo.getProposal(id)!;
}

export function sendBackProposal(deps: { repo: Repo; bus: EventBus }, id: number, note: string): ShopifyProposal {
  if (!note.trim()) throw new Error('Tell the agents what to change');
  const p = pending(deps.repo, id);
  if (inFlight.has(id)) throw new Error('This draft is being approved right now');
  deps.repo.updateProposal(id, { status: 'sent_back', note: note.trim() });
  deps.bus.emit({ type: 'draft_resolved', draftId: id, decision: 'sent_back', store: 'shopify' });
  deps.bus.emit({ type: 'log', text: `You sent back "${p.productTitle}": ${note.trim()}` });
  return deps.repo.getProposal(id)!;
}
