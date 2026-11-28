import { test, expect } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { openDb, migrate } from '../../server/db';
import { Repo } from '../../server/repo';
import { getSettings, setSettings } from '../../server/settings';

const repo = () => new Repo(openDb(':memory:'));

test('shopify settings defaults and nested merge', () => {
  const r = repo();
  const s = getSettings(r);
  expect(s.capUsd).toBe(5);
  expect(s.shopify).toEqual({ domain: 'w7x0g3-pg.myshopify.com', niche: 'pet grooming products for cats and dogs, led by a steam grooming brush',
    multiplier: 2.3, floor: 1.8, ceilingUsd: 120, autoPricing: true,
    tagAllowlist: ['steam-brush', 'pet-grooming', 'cat-grooming', 'dog-grooming', 'deshedding'], feePct: 3, feeFixedUsd: 0.3, connectedAt: null });
  setSettings(r, { shopify: { ...s.shopify, multiplier: 2.5 } });
  expect(getSettings(r).shopify.multiplier).toBe(2.5);
  expect(getSettings(r).shopify.floor).toBe(1.8);
});

test('old databases gain the store column', () => {
  const db = new DatabaseSync(':memory:');
  db.exec("CREATE TABLE chats (id INTEGER PRIMARY KEY, agent TEXT NOT NULL, role TEXT NOT NULL, text TEXT NOT NULL, at TEXT NOT NULL); CREATE TABLE instructions (id INTEGER PRIMARY KEY, agent TEXT, text TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, at TEXT NOT NULL);");
  db.exec("INSERT INTO chats(agent,role,text,at) VALUES('scout','user','old','x')");
  migrate(db); migrate(db);
  const r = new Repo(db);
  expect(r.recentChats('scout', 5)).toEqual([{ role: 'user', text: 'old' }]);
});

test('chats and instructions are separated by store', () => {
  const r = repo();
  r.addInstruction('scout', 'focus on planners');
  r.addInstruction('scout', 'focus on dog beds', 'shopify');
  expect(r.activeInstructions('scout')).toEqual(['focus on planners']);
  expect(r.activeInstructions('scout', 'shopify')).toEqual(['focus on dog beds']);
  r.addChat('scout', 'user', 'etsy msg');
  r.addChat('scout', 'user', 'shop msg', 'shopify');
  expect(r.recentChats('scout', 5, 'shopify').map(c => c.text)).toEqual(['shop msg']);
});

test('proposals round-trip and pending lookup', () => {
  const r = repo();
  const id = r.insertProposal({ kind: 'cleanup', productGid: 'gid://p/1', productTitle: 'Bed', before: { a: 1 }, after: { a: 2 } });
  expect(r.getProposal(id)).toMatchObject({ kind: 'cleanup', status: 'pending', before: { a: 1 }, after: { a: 2 }, note: null, error: null });
  expect(r.pendingProposalFor('gid://p/1')?.id).toBe(id);
  r.updateProposal(id, { status: 'approved' });
  expect(r.pendingProposalFor('gid://p/1')).toBeNull();
  expect(r.listProposals('approved')).toHaveLength(1);
});

test('price changes filter by product and time; weekly outputs', () => {
  const r = repo();
  r.addPriceChange({ productGid: 'p1', variantGid: 'v1', oldPrice: '10.00', newPrice: '11.00', reason: 'x', at: '2026-11-01T00:00:00.000Z' });
  r.addPriceChange({ productGid: 'p1', variantGid: 'v1', oldPrice: '11.00', newPrice: '12.00', reason: 'y', at: '2026-11-27T00:00:00.000Z' });
  r.addPriceChange({ productGid: 'p2', variantGid: 'v2', oldPrice: '5.00', newPrice: '6.00', reason: 'z', at: '2026-11-27T00:00:00.000Z' });
  expect(r.priceChangesSince('p1', '2026-11-20T00:00:00.000Z').map(c => c.newPrice)).toEqual(['12.00']);
  const id = r.listPriceChanges(10)[0].id;
  r.markPriceChangeUndone(id);
  expect(r.listPriceChanges(10).find(c => c.id === id)?.undone).toBe(true);
  expect(r.getWeekly('2026-W48', 'report')).toBeNull();
  r.saveWeekly('2026-W48', 'report', { orders7: 1 });
  expect(r.getWeekly('2026-W48', 'report')).toEqual({ orders7: 1 });
});

test('content items', () => {
  const r = repo();
  r.insertContentItems('2026-W48', [{ kind: 'pin', payload: { title: 'T' } }]);
  const [it] = r.listContentItems('2026-W48');
  expect(it).toMatchObject({ kind: 'pin', payload: { title: 'T' }, posted: false });
  r.markPosted(it.id);
  expect(r.listContentItems()[0].posted).toBe(true);
});
