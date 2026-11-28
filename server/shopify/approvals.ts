import type { Repo } from '../repo';
import type { EventBus } from '../events';
import type { ShopifyProposal } from '../types';
import { getSettings } from '../settings';
import type { CleanupChange, ShopProduct, ShopifyApi } from './client';
import { applyPrices, startingPrice } from './pricing';

export const MARKER_TAG = 'pawsease-cleaned';
type Deps = { repo: Repo; bus: EventBus; shopify: Pick<ShopifyApi, 'getProduct' | 'applyCleanup' | 'setPrices' | 'setStatus'> };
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
    else {
      const before = p.before as { variantId: string; price: string }[];
      const after = p.after as { variantId: string; price: string }[];
      await deps.shopify.setPrices(p.productGid, after);
      for (const a of after) repo.addPriceChange({ productGid: p.productGid, variantGid: a.variantId, oldPrice: before.find(b => b.variantId === a.variantId)?.price ?? a.price, newPrice: a.price, reason: 'approved by you' });
    }
    repo.updateProposal(id, { status: 'approved', error: null });
    bus.emit({ type: 'draft_resolved', draftId: id, decision: 'approved', store: 'shopify' });
    bus.emit({ type: 'log', text: p.kind === 'draft' ? `"${p.productTitle}" is now hidden (draft)` : `Updated "${p.productTitle}" in Shopify` });
    return repo.getProposal(id)!;
  } catch (e) {
    const msg = (e as Error).message;
    repo.updateProposal(id, { error: msg });
    bus.emit({ type: 'log', text: `Couldn't update "${p.productTitle}": ${msg}` });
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
  // The marker tag is added in the same final step as the tags, so a failure earlier leaves the product un-marked.
  await deps.shopify.applyCleanup(p.productGid, change, [MARKER_TAG]);
  const s = getSettings(deps.repo).shopify;
  const changes = current.variants.map(v => ({ variantId: v.id, cost: v.unitCost, oldPrice: v.price, newPrice: v.unitCost == null ? 0 : Number(startingPrice(v.unitCost, s.multiplier)) }));
  await applyPrices(deps, p.productGid, changes, 'starting price', change.title);
}

export function sendBackProposal(deps: { repo: Repo; bus: EventBus }, id: number, note: string): ShopifyProposal {
  if (!note.trim()) throw new Error('Tell the agents what to change');
  const p = pending(deps.repo, id);
  deps.repo.updateProposal(id, { status: 'sent_back', note: note.trim() });
  deps.bus.emit({ type: 'draft_resolved', draftId: id, decision: 'sent_back', store: 'shopify' });
  deps.bus.emit({ type: 'log', text: `You sent back "${p.productTitle}": ${note.trim()}` });
  return deps.repo.getProposal(id)!;
}
