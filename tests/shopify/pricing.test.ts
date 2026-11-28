import { test, expect } from 'vitest';
import { openDb } from '../../server/db';
import { Repo } from '../../server/repo';
import { EventBus } from '../../server/events';
import { DEFAULT_SHOPIFY, setSettings } from '../../server/settings';
import { startingPrice, floorPrice, clampPrice, needsDraft, applyPrices, undoPriceChange, weekChangePct, weekBase } from '../../server/shopify/pricing';
import type { BusEvent } from '../../server/types';

const s = DEFAULT_SHOPIFY;

test('starting price rounds up to .99', () => {
  expect(startingPrice(16.91, 2.3)).toBe('38.99');
  expect(startingPrice(10.02, 2.3)).toBe('23.99');
  expect(startingPrice(39 / 2.3, 2.3)).toBe('39.99');
  expect(startingPrice(39.99 / 2.3, 2.3)).toBe('39.99');
});

test('floor, clamp and draft rules', () => {
  expect(floorPrice(10, 1.8)).toBe(18);
  expect(clampPrice(40, 60, 10, s)).toBe(50);
  expect(clampPrice(40, 10, 10, s)).toBe(30);
  expect(clampPrice(20, 15, 10, s)).toBe(18);
  expect(clampPrice(50, 55, 10, s, 40)).toBeNull();      // already +25% on the week's base
  expect(clampPrice(44, 60, 10, s, 40)).toBe(50);        // band is measured from the base (40), not the current price
  expect(clampPrice(120, 200, 10, s, 100)).toBe(125);
  expect(clampPrice(40, 40, 10, s)).toBeNull();
  expect(needsDraft(111.21, s)).toBe(true);
  expect(needsDraft(30, s)).toBe(false);
});

function setup() {
  const repo = new Repo(openDb(':memory:'));
  const bus = new EventBus(repo);
  const events: BusEvent[] = []; bus.on(e => events.push(e));
  const calls: any[] = [];
  const live: Record<string, { price: string; unitCost: number | null }> = {};
  const shopify: any = {
    setPrices: async (p: string, prices: any[]) => { calls.push({ p, prices }); for (const x of prices) live[x.variantId] = { ...(live[x.variantId] ?? { unitCost: 10 }), price: x.price }; },
    getProduct: async (id: string) => ({ id, title: 'Brush', variants: Object.entries(live).map(([vid, v]) => ({ id: vid, title: '', price: v.price, unitCost: v.unitCost })) }),
  };
  return { repo, bus, events, calls, deps: { repo, bus, shopify } };
}

test('applyPrices skips variants with no cost and writes the rest once', async () => {
  const { deps, calls, repo, events } = setup();
  const rows = await applyPrices(deps, 'p1', [
    { variantId: 'v1', cost: null, oldPrice: '20.00', newPrice: 25 },
    { variantId: 'v2', cost: 10, oldPrice: '20.00', newPrice: 23.99 },
  ], 'starting price');
  expect(calls).toEqual([{ p: 'p1', prices: [{ variantId: 'v2', price: '23.99' }] }]);
  expect(rows).toHaveLength(1);
  expect(repo.listPriceChanges(10)[0]).toMatchObject({ variantGid: 'v2', oldPrice: '20.00', newPrice: '23.99', reason: 'starting price' });
  expect(events.some(e => e.type === 'log' && e.text.includes('no cost for v1'))).toBe(true);
});

test('with automatic pricing off, a price proposal is created instead', async () => {
  const { deps, calls, repo } = setup();
  setSettings(repo, { shopify: { ...DEFAULT_SHOPIFY, autoPricing: false } });
  const rows = await applyPrices(deps, 'p1', [{ variantId: 'v2', cost: 10, oldPrice: '20.00', newPrice: 23.99 }], 'weekly', 'Bed');
  expect(rows).toEqual([]);
  expect(calls).toEqual([]);
  expect(repo.listProposals('pending')[0]).toMatchObject({ kind: 'price', productGid: 'p1', productTitle: 'Bed', after: [{ variantId: 'v2', price: '23.99' }] });
});

test('undo restores the old price once', async () => {
  const { deps, calls, repo } = setup();
  const [row] = await applyPrices(deps, 'p1', [{ variantId: 'v2', cost: 10, oldPrice: '20.00', newPrice: 23.99 }], 'x');
  await undoPriceChange(deps, row.id);
  expect(calls.at(-1)).toEqual({ p: 'p1', prices: [{ variantId: 'v2', price: '20.00' }] });
  expect(repo.getPriceChange(row.id)?.undone).toBe(true);
  expect(repo.listPriceChanges(5)[0]).toMatchObject({ oldPrice: '23.99', newPrice: '20.00', reason: 'undo', undone: true });
  await expect(undoPriceChange(deps, row.id)).rejects.toThrow('Already undone');
});

test('undo only works on the latest change, when the live price still matches, and never below the floor', async () => {
  const { deps, repo } = setup();
  const [a] = await applyPrices(deps, 'p1', [{ variantId: 'v1', cost: 10, oldPrice: '40.00', newPrice: 44 }], 'x');
  const [b] = await applyPrices(deps, 'p1', [{ variantId: 'v1', cost: 10, oldPrice: '44.00', newPrice: 41 }], 'y');
  await expect(undoPriceChange(deps, a.id)).rejects.toThrow('undo that one first');
  (deps.shopify as any).setPrices('p1', [{ variantId: 'v1', price: '39.00' }]); // changed by hand in Shopify
  await expect(undoPriceChange(deps, b.id)).rejects.toThrow('changed in Shopify since');
  const [c] = await applyPrices(deps, 'p2', [{ variantId: 'v9', cost: 10, oldPrice: '15.00', newPrice: 23.99 }], 'starting price');
  await expect(undoPriceChange(deps, c.id)).rejects.toThrow('below your lowest allowed price');
  expect(repo.getPriceChange(c.id)?.undone).toBe(false);
});

test('with automatic pricing off, only one price card waits per product', async () => {
  const { deps, repo } = setup();
  setSettings(repo, { shopify: { ...DEFAULT_SHOPIFY, autoPricing: false } });
  await applyPrices(deps, 'p1', [{ variantId: 'v2', cost: 10, oldPrice: '20.00', newPrice: 23.99 }], 'weekly', 'Bed');
  await applyPrices(deps, 'p1', [{ variantId: 'v2', cost: 10, oldPrice: '20.00', newPrice: 22.99 }], 'weekly', 'Bed');
  expect(repo.listProposals('pending').filter(p => p.kind === 'price')).toHaveLength(1);
});

test('week change percent compares with the price 7 days ago', () => {
  const { repo } = setup();
  const now = new Date('2026-11-28T12:00:00Z');
  repo.addPriceChange({ productGid: 'p1', variantGid: 'v1', oldPrice: '40.00', newPrice: '44.00', reason: 'r', at: '2026-11-25T00:00:00.000Z' });
  expect(weekChangePct(repo, 'p1', 'v1', 44, now)).toBeCloseTo(10);
  expect(weekChangePct(repo, 'p2', 'v9', 44, now)).toBe(0);
  expect(weekBase(repo, 'p1', 'v1', 44, now)).toBe(40);
  expect(weekBase(repo, 'p2', 'v9', 44, now)).toBe(44);
});
