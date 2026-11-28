import { test, expect, vi, beforeEach } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../../server/db';
import { Repo } from '../../server/repo';
import { EventBus } from '../../server/events';
import { runPipeline } from '../../server/pipeline';
import { CapReachedError } from '../../server/llm/budget';
import { ShopifyNotConnectedError } from '../../server/shopify/client';
import { setSettings, DEFAULT_SHOPIFY } from '../../server/settings';
import type { BusEvent } from '../../server/types';
import { fakeLlm } from '../agents/fakeLlm';

const etsy = vi.hoisted(() => ({ analyze: vi.fn(), scout: vi.fn(), make: vi.fn(), list: vi.fn() }));
vi.mock('../../server/agents/analyst', () => ({ analyze: etsy.analyze }));
vi.mock('../../server/agents/scout', async (orig) => ({ ...(await orig() as any), scout: etsy.scout }));
vi.mock('../../server/agents/maker', () => ({ make: etsy.make }));
vi.mock('../../server/agents/lister', () => ({ list: etsy.list }));
const shop = vi.hoisted(() => ({ proposeCleanup: vi.fn(), weeklyReport: vi.fn(), productIdeas: vi.fn(), contentPack: vi.fn() }));
vi.mock('../../server/agents/shopify/lister', async (orig) => ({ ...(await orig() as any), proposeCleanup: shop.proposeCleanup }));
vi.mock('../../server/agents/shopify/analyst', async (orig) => ({ ...(await orig() as any), weeklyReport: shop.weeklyReport }));
vi.mock('../../server/agents/shopify/scout', async (orig) => ({ ...(await orig() as any), productIdeas: shop.productIdeas }));
vi.mock('../../server/agents/shopify/marketer', async (orig) => ({ ...(await orig() as any), contentPack: shop.contentPack }));

const MONDAY = new Date(2026, 10, 30, 9, 0, 0);
const TUESDAY = new Date(2026, 11, 1, 9, 0, 0);
const product = { id: 'gid://p/1', title: 'New Bed', handle: 'new-bed', status: 'ACTIVE', createdAt: '2026-11-29T00:00:00Z', productType: '', tags: [], descriptionHtml: '',
  seoTitle: null, seoDescription: null, options: [], variants: [{ id: 'v1', title: 'x', price: '30.00', unitCost: 10 }], imageUrls: [] };
const report = { week: '2026-W49', orders7: 0, revenue7: 0, profit7: 0, orders28: 0, revenue28: 0, best: [], noSales28: [], suggestions: ['x'], units7: {}, units28: {}, missingCostItems: 0 };

beforeEach(() => {
  vi.resetAllMocks();
  etsy.analyze.mockResolvedValue('notes');
  etsy.scout.mockResolvedValue([{ title: 'Chore Chart', niche: 'n', keywords: [], priceLowCents: 1, priceHighCents: 2, rationale: 'r' }]);
  etsy.make.mockResolvedValue({ spec: {}, pdfPaths: [], imagePaths: [] });
  etsy.list.mockResolvedValue({ title: 'Chore Chart', tags: [], description: 'd', priceCents: 500 });
  shop.proposeCleanup.mockResolvedValue({ title: 'Clean Bed', descriptionHtml: '', productType: '', tags: [], seoTitle: '', seoDescription: '', optionRenames: [] });
  shop.weeklyReport.mockResolvedValue(report);
  shop.productIdeas.mockResolvedValue([{ title: 'Vest', why: 'w', searchTerms: ['vest'], targetPriceUsd: 30, cjSearchUrl: 'u' }]);
  shop.contentPack.mockResolvedValue([{ kind: 'outreach', payload: { message: 'hi' } }]);
});

function setup(now: Date, shopifyOver: Record<string, any> = {}) {
  const repo = new Repo(openDb(':memory:'));
  setSettings(repo, { etsyEnabled: true, shopify: { ...DEFAULT_SHOPIFY, connectedAt: '2026-11-28T00:00:00.000Z' } });
  const bus = new EventBus(repo);
  const events: BusEvent[] = []; bus.on(e => events.push(e));
  const shopify: any = { shopName: async () => 'PawsEase', productsToClean: async () => [product], allProducts: async () => [product], getProduct: async () => product, setPrices: async () => {}, ...shopifyOver };
  const { llm } = fakeLlm([]);
  const deps = { llm, repo, bus, productsDir: mkdtempSync(join(tmpdir(), 'acr-p-')), marketingDir: mkdtempSync(join(tmpdir(), 'acr-m-')), shopify, now: () => now };
  return { repo, events, deps };
}

test('without a Shopify connection the Etsy run still happens', async () => {
  const { deps, repo, events } = setup(TUESDAY, { shopName: async () => { throw new ShopifyNotConnectedError(); } });
  await runPipeline(deps);
  expect(events.some(e => e.type === 'log' && e.text === 'Connect Shopify in Settings')).toBe(true);
  expect(repo.listDrafts('pending')).toHaveLength(1);
});

test('cleanup proposes once per new product, and a draft when the floor price is over the ceiling', async () => {
  const pricey = { ...product, id: 'gid://p/2', title: 'Ramp', variants: [{ id: 'v2', title: 'x', price: '141.07', unitCost: 111.21 }] };
  const { deps, repo } = setup(TUESDAY, { productsToClean: async () => [product, pricey] });
  await runPipeline(deps);
  await runPipeline(deps);
  const kinds = repo.listProposals('pending').map(p => `${p.kind}:${p.productTitle}`);
  expect(kinds).toEqual(['cleanup:New Bed', 'cleanup:Ramp', 'draft:Ramp']);
  expect(shop.proposeCleanup).toHaveBeenCalledTimes(2);
});

test('Monday saves all four weekly pieces; Tuesday skips them; force runs them', async () => {
  const m = setup(MONDAY);
  await runPipeline(m.deps);
  for (const piece of ['report', 'repricing', 'ideas', 'pack'] as const) expect(m.repo.getWeekly('2026-W49', piece)).not.toBeNull();
  expect(m.repo.listContentItems('2026-W49')).toHaveLength(1);

  const t = setup(TUESDAY);
  await runPipeline(t.deps);
  expect(shop.weeklyReport).toHaveBeenCalledTimes(1);
  await runPipeline(t.deps, { steps: ['weekly'], forceWeekly: true });
  expect(shop.weeklyReport).toHaveBeenCalledTimes(2);
});

test('a weekly job cut off by the cap resumes without redoing finished pieces', async () => {
  const { deps, repo, events } = setup(MONDAY);
  shop.productIdeas.mockRejectedValueOnce(new CapReachedError());
  await runPipeline(deps);
  expect(events.at(-1)).toMatchObject({ type: 'run', state: 'stopped' });
  expect(repo.getWeekly('2026-W49', 'report')).not.toBeNull();
  expect(repo.getWeekly('2026-W49', 'repricing')).not.toBeNull();
  expect(repo.getWeekly('2026-W49', 'ideas')).toBeNull();
  expect(repo.getWeekly('2026-W49', 'pack')).toBeNull();
  await runPipeline(deps);
  expect(shop.weeklyReport).toHaveBeenCalledTimes(1);
  expect(repo.getWeekly('2026-W49', 'ideas')).not.toBeNull();
  expect(repo.getWeekly('2026-W49', 'pack')).not.toBeNull();
});

test('sent-back proposals are re-proposed with the note', async () => {
  const { deps, repo } = setup(TUESDAY, { productsToClean: async () => [] });
  const id = repo.insertProposal({ kind: 'cleanup', productGid: product.id, productTitle: 'New Bed', before: product, after: {} });
  repo.updateProposal(id, { status: 'sent_back', note: 'shorter title' });
  await runPipeline(deps);
  expect(shop.proposeCleanup.mock.calls[0][5]).toBe('shorter title');
  expect(repo.getProposal(id)?.status).toBe('failed');
  expect(repo.listProposals('pending')).toHaveLength(1);
});

test('any other Shopify error is logged and the Etsy run still happens', async () => {
  const { deps, repo, events } = setup(TUESDAY, { productsToClean: async () => { throw new Error('Shopify error 503'); } });
  await runPipeline(deps);
  expect(events.some(e => e.type === 'log' && e.text.includes('Shopify work skipped this run: Shopify error 503'))).toBe(true);
  expect(repo.listDrafts('pending')).toHaveLength(1);
});

test('a product already repriced this week is not repriced again by a second weekly run', async () => {
  const seller = { ...product, createdAt: '2026-09-01T00:00:00Z' };
  const prices: string[] = [];
  const { deps, repo } = setup(new Date(), { allProducts: async () => [seller], setPrices: async (_g: string, p: any[]) => { prices.push(p[0].price); } });
  shop.weeklyReport.mockResolvedValue({ ...report, units7: { [seller.id]: 5 }, units28: { [seller.id]: 9 } });
  await runPipeline(deps, { steps: ['weekly'], forceWeekly: true });
  const after1 = prices.length;
  expect(after1).toBe(1);
  // simulate a cut-off run that never saved its "done" marker
  (repo as any).db.prepare("DELETE FROM weekly_outputs WHERE piece='repricing'").run();
  await runPipeline(deps, { steps: ['weekly'], forceWeekly: true });
  expect(prices.length).toBe(after1);
});

test('a send-back note survives when revising fails', async () => {
  const { deps, repo } = setup(TUESDAY, { productsToClean: async () => [] });
  const id = repo.insertProposal({ kind: 'cleanup', productGid: product.id, productTitle: 'New Bed', before: product, after: {} });
  repo.updateProposal(id, { status: 'sent_back', note: 'mention cats' });
  shop.proposeCleanup.mockRejectedValueOnce(new Error('model output was invalid'));
  await runPipeline(deps);
  expect(repo.getProposal(id)).toMatchObject({ status: 'sent_back', note: 'mention cats' });
});

test('with Etsy switched off, a run does only the Shopify work', async () => {
  const { deps, repo } = setup(TUESDAY);
  setSettings(repo, { etsyEnabled: false });
  await runPipeline(deps);
  expect(etsy.scout).not.toHaveBeenCalled();
  expect(repo.listDrafts('pending')).toHaveLength(0);
  expect(repo.listProposals('pending').length).toBeGreaterThan(0);
});
