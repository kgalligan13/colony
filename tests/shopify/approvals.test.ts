import { test, expect } from 'vitest';
import { openDb } from '../../server/db';
import { Repo } from '../../server/repo';
import { EventBus } from '../../server/events';
import { approveProposal, dismissProposal, sendBackProposal } from '../../server/shopify/approvals';
import { ShopifyUserError, type ShopProduct, type CleanupChange } from '../../server/shopify/client';
import type { BusEvent } from '../../server/types';

const product: ShopProduct = { id: 'gid://shopify/Product/1', title: 'Old', handle: 'bed', status: 'ACTIVE', createdAt: '2026-11-29T00:00:00Z', productType: '', tags: [],
  descriptionHtml: '', seoTitle: null, seoDescription: null,
  options: [{ id: 'opt9', name: 'Color', values: [{ id: 'val5', name: 'Good Coffee' }] }],
  variants: [{ id: 'v1', title: 'Coffee', price: '30.00', unitCost: 10 }, { id: 'v2', title: 'Grey', price: '30.00', unitCost: null }], imageUrls: [] };
const change: CleanupChange = { title: 'Steam Grooming Brush', descriptionHtml: '<p>Soft.</p>', productType: 'Pet Grooming', tags: ['steam-brush'], seoTitle: 'S', seoDescription: 'SD',
  optionRenames: [{ optionId: 'opt9', values: [{ id: 'val5', name: 'Coffee' }] }] };

function setup(over: Partial<Record<string, any>> = {}) {
  const repo = new Repo(openDb(':memory:'));
  const bus = new EventBus(repo);
  const events: BusEvent[] = []; bus.on(e => events.push(e));
  const calls: string[] = [];
  const shopify: any = {
    getProduct: async () => product,
    applyCleanup: async (_g: string, _c: CleanupChange, add: string[]) => { calls.push('apply:' + add.join(',')); },
    setPrices: async (_g: string, prices: any[]) => { calls.push('prices:' + prices.map((p: any) => `${p.variantId}=${p.price}`).join(',')); },
    setStatus: async (_g: string, s: string) => { calls.push('status:' + s); },
    addTags: async (_g: string, t: string[]) => { calls.push('tags:' + t.join(',')); },
    ...over,
  };
  const id = repo.insertProposal({ kind: 'cleanup', productGid: product.id, productTitle: product.title, before: product, after: change });
  return { repo, bus, events, calls, id, deps: { repo, bus, shopify } };
}

test('approving a cleanup applies it, keeps a price already above the starting price, then marks it cleaned', async () => {
  const { deps, calls, id, events } = setup();
  const p = await approveProposal(deps, id);
  expect(p.status).toBe('approved');
  expect(calls).toEqual(['apply:', 'tags:pawsease-cleaned']);
  expect(events).toContainEqual({ type: 'draft_resolved', draftId: id, decision: 'approved', store: 'shopify' });
});

test('a cleanup raises a price that is below the starting price, and only marks it cleaned after pricing works', async () => {
  const cheap = { ...product, variants: [{ id: 'v1', title: 'Coffee', price: '15.00', unitCost: 10 }] };
  const ok = setup({ getProduct: async () => cheap });
  await approveProposal(ok.deps, ok.id);
  expect(ok.calls).toEqual(['apply:', 'prices:v1=23.99', 'tags:pawsease-cleaned']);
  const bad = setup({ getProduct: async () => cheap, setPrices: async () => { throw new ShopifyUserError('Price invalid'); } });
  await expect(approveProposal(bad.deps, bad.id)).rejects.toThrow('Price invalid');
  expect(bad.calls).toEqual(['apply:']);
});

test('a product deleted in Shopify keeps the card pending with a clear error', async () => {
  const { deps, calls, id, repo } = setup({ getProduct: async () => null });
  await expect(approveProposal(deps, id)).rejects.toThrow('This product no longer exists in Shopify');
  expect(repo.getProposal(id)).toMatchObject({ status: 'pending', error: 'This product no longer exists in Shopify' });
  expect(calls).toEqual([]);
});

test('a product whose options changed is refused', async () => {
  const { deps, id } = setup({ getProduct: async () => ({ ...product, options: [{ id: 'optNEW', name: 'Size', values: [] }] }) });
  await expect(approveProposal(deps, id)).rejects.toThrow('This product changed in Shopify since the proposal; send it back to refresh');
});

test('a Shopify error leaves it pending, unmarked, with the message', async () => {
  const { deps, id, repo, calls } = setup({ applyCleanup: async () => { throw new ShopifyUserError('Title is too long'); } });
  await expect(approveProposal(deps, id)).rejects.toThrow('Title is too long');
  expect(repo.getProposal(id)).toMatchObject({ status: 'pending', error: 'Title is too long' });
  expect(calls).toEqual([]);
});

test('a draft proposal hides the product', async () => {
  const { deps, calls, repo } = setup();
  const id = repo.insertProposal({ kind: 'draft', productGid: product.id, productTitle: 'Ramp', before: { status: 'ACTIVE' }, after: { status: 'DRAFT' } });
  await approveProposal(deps, id);
  expect(calls).toEqual(['status:DRAFT']);
});

test('a price proposal applies its prices and records them', async () => {
  const { deps, calls, repo } = setup();
  const id = repo.insertProposal({ kind: 'price', productGid: product.id, productTitle: 'Bed', before: [{ variantId: 'v1', price: '30.00' }], after: [{ variantId: 'v1', price: '27.99' }] });
  await approveProposal(deps, id);
  expect(calls).toEqual(['prices:v1=27.99']);
  expect(repo.listPriceChanges(5)[0]).toMatchObject({ variantGid: 'v1', oldPrice: '30.00', newPrice: '27.99' });
});

test('a stale price card is dropped instead of applied', async () => {
  const { deps, calls, repo } = setup();
  const id = repo.insertProposal({ kind: 'price', productGid: product.id, productTitle: 'Bed', before: [{ variantId: 'v1', price: '33.00' }], after: [{ variantId: 'v1', price: '29.99' }] });
  await expect(approveProposal(deps, id)).rejects.toThrow('Prices changed since');
  expect(calls).toEqual([]);
  expect(repo.getProposal(id)?.status).toBe('failed');
});

test('hide and price cards can be dismissed', async () => {
  const { deps, repo } = setup();
  const id = repo.insertProposal({ kind: 'draft', productGid: product.id, productTitle: 'Ramp', before: { status: 'ACTIVE' }, after: { status: 'DRAFT' } });
  expect(dismissProposal(deps, id).status).toBe('dismissed');
  expect(repo.pendingProposalFor(product.id)?.id).not.toBe(id);
});

test('send back needs a note; approvals are guarded', async () => {
  const { deps, id, repo } = setup({ applyCleanup: async () => { await new Promise(r => setTimeout(r, 20)); } });
  expect(() => sendBackProposal(deps, id, ' ')).toThrow('Tell the agents what to change');
  const first = approveProposal(deps, id);
  await expect(approveProposal(deps, id)).rejects.toThrow('This draft is already being approved');
  expect(() => sendBackProposal(deps, id, 'wait')).toThrow('being approved right now');
  await first;
  await expect(approveProposal(deps, id)).rejects.toThrow('This draft was already handled');
  const id2 = repo.insertProposal({ kind: 'cleanup', productGid: 'p2', productTitle: 'X', before: product, after: change });
  expect(sendBackProposal(deps, id2, 'shorter title')).toMatchObject({ status: 'sent_back', note: 'shorter title' });
});
