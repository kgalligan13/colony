import { test, expect } from 'vitest';
import { initialState, reduce, type UiState } from '../../web/state';
import type { Draft } from '../../server/types';

const draft = (id: number): Draft => ({ id, productId: 1, title: 'P' + id, tags: [], description: '', priceCents: 500, status: 'pending', note: null, etsyListingId: null });
const s0 = (): UiState => ({ ...initialState(), drafts: [draft(1), draft(2)] });

test('agent_status updates that agent', () => {
  const s = reduce(s0(), { type: 'agent_status', agent: 'maker', status: 'working', task: 'Designing' });
  expect(s.agents.maker).toEqual({ status: 'working', task: 'Designing' });
  expect(s.agents.scout.status).toBe('idle');
});

test('draft_ready asks for a refresh', () => {
  expect(reduce(s0(), { type: 'draft_ready', draftId: 3 }).needsRefresh).toBe(true);
});

test('draft_resolved removes the draft', () => {
  expect(reduce(s0(), { type: 'draft_resolved', draftId: 1, decision: 'approved' }).drafts.map(d => d.id)).toEqual([2]);
});

test('chat appends to that agent\'s thread', () => {
  let s = reduce(s0(), { type: 'chat', agent: 'scout', role: 'user', text: 'hi' });
  s = reduce(s, { type: 'chat', agent: 'scout', role: 'agent', text: 'hello' });
  expect(s.chats.scout).toEqual([{ role: 'user', text: 'hi', store: 'etsy' }, { role: 'agent', text: 'hello', store: 'etsy' }]);
  expect(s.chats.maker).toEqual([]);
});

test('run stopped sets the banner and clears running', () => {
  let s = reduce(s0(), { type: 'run', state: 'started' });
  expect(s.running).toBe(true);
  expect(s.banner).toBeNull();
  s = reduce(s, { type: 'run', state: 'stopped', reason: 'Stopped: daily spending limit reached' });
  expect(s.running).toBe(false);
  expect(s.banner).toBe('Stopped: daily spending limit reached');
});

test('a finished run clears the banner', () => {
  const s = reduce({ ...s0(), banner: 'old' }, { type: 'run', state: 'finished' });
  expect(s.banner).toBeNull();
});

test('cost updates spend and cap', () => {
  expect(reduce(s0(), { type: 'cost', todayUsd: 1.25, capUsd: 4 })).toMatchObject({ todayUsd: 1.25, capUsd: 4 });
});

test('activity keeps 30 lines, newest first', () => {
  let s = s0();
  for (let i = 0; i < 35; i++) s = reduce(s, { type: 'log', text: 'l' + i });
  expect(s.activity).toHaveLength(30);
  expect(s.activity[0].text).toBe('l34');
});

test('reducer does not mutate the previous state', () => {
  const a = s0();
  reduce(a, { type: 'draft_resolved', draftId: 1, decision: 'approved' });
  expect(a.drafts).toHaveLength(2);
});

const proposal = (id: number) => ({ id, kind: 'cleanup' as const, productGid: 'p' + id, productTitle: 'Bed', before: {}, after: {}, status: 'pending' as const, note: null, error: null });

test('snapshot fills shopify proposals and connection', () => {
  const snap: any = { settings: { capUsd: 5 }, hasApiKey: true, etsyConnected: false, etsy: {}, drafts: [draft(1)], activity: [], todayUsd: 0, running: false,
    agents: initialState().agents, shopifyConnected: true, proposals: [proposal(1)] };
  const s = reduce(initialState(), { type: 'snapshot', snap });
  expect(s.proposals.map(p => p.id)).toEqual([1]);
  expect(s.shopifyConnected).toBe(true);
});

test('a resolved shopify proposal is removed without touching an etsy draft with the same id', () => {
  const s = reduce({ ...s0(), proposals: [proposal(1)] }, { type: 'draft_resolved', draftId: 1, decision: 'approved', store: 'shopify' });
  expect(s.proposals).toEqual([]);
  expect(s.drafts.map(d => d.id)).toEqual([1, 2]);
});

test('chat messages remember their store; marketer threads work', () => {
  let s = reduce(s0(), { type: 'chat', agent: 'marketer', role: 'agent', text: 'pins ready', store: 'shopify' });
  s = reduce(s, { type: 'chat', agent: 'scout', role: 'user', text: 'etsy q' });
  expect(s.chats.marketer).toEqual([{ role: 'agent', text: 'pins ready', store: 'shopify' }]);
  expect(s.chats.scout).toEqual([{ role: 'user', text: 'etsy q', store: 'etsy' }]);
});
