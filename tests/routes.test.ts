import { test, expect, afterEach, describe } from 'vitest';
import { getSettings } from '../server/settings';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { openDb } from '../server/db';
import { Repo } from '../server/repo';
import { EventBus } from '../server/events';
import { buildServer } from '../server/routes';
import type { FastifyInstance } from 'fastify';

let app: FastifyInstance | undefined;
afterEach(async () => { await app?.close(); app = undefined; });

function setup(over: Partial<Parameters<typeof buildServer>[0]> = {}) {
  const repo = new Repo(openDb(':memory:'));
  const bus = new EventBus(repo);
  const dataDir = mkdtempSync(join(tmpdir(), 'acr-data-'));
  let running = false;
  const runs: number[] = [];
  app = buildServer({
    repo, bus, dataDir, exportsDir: mkdtempSync(join(tmpdir(), 'acr-exp-')),
    llm: { run: async () => ({ text: 'hello', parsed: undefined }) } as any,
    run: async () => { runs.push(1); }, isRunning: () => running,
    ...over,
  });
  return { repo, bus, dataDir, app: app!, setRunning: (v: boolean) => { running = v; }, runs };
}
function seedDraft(repo: Repo) {
  const dir = mkdtempSync(join(tmpdir(), 'acr-f-'));
  const f = (n: string) => { const p = join(dir, n); writeFileSync(p, 'x'); return p; };
  const runId = repo.startRun(); repo.finishRun(runId, 'finished');
  const ideaId = repo.insertIdea({ runId, title: 'P', niche: 'n', keywords: [], priceLowCents: 1, priceHighCents: 2, rationale: '' });
  const productId = repo.insertProduct({ ideaId, spec: {}, pdfPaths: [f('a.pdf')], imagePaths: [f('photo-1.png')] });
  return repo.insertDraft({ productId, title: 'Planner', tags: ['a'], description: 'd', priceCents: 500 });
}

test('starting a run without an API key explains what to do', async () => {
  const { app, runs } = setup();
  const r = await app.inject({ method: 'POST', url: '/api/run', payload: {} });
  expect(r.statusCode).toBe(400);
  expect(r.json()).toEqual({ error: 'Add your Anthropic API key in Settings' });
  expect(runs).toHaveLength(0);
});

test('starting a run while one is going is refused', async () => {
  const { app, setRunning } = setup();
  await app.inject({ method: 'PUT', url: '/api/secrets/anthropic', payload: { key: 'sk-ant-test' } });
  setRunning(true);
  const r = await app.inject({ method: 'POST', url: '/api/run', payload: {} });
  expect(r.statusCode).toBe(409);
  expect(r.json()).toEqual({ error: 'A run is already going' });
});

test('a run starts with a key', async () => {
  const { app, runs } = setup();
  await app.inject({ method: 'PUT', url: '/api/secrets/anthropic', payload: { key: 'sk-ant-test' } });
  const r = await app.inject({ method: 'POST', url: '/api/run', payload: {} });
  expect(r.statusCode).toBe(202);
  expect(runs).toHaveLength(1);
});

test('the saved key is never sent back', async () => {
  const { app } = setup();
  const put = await app.inject({ method: 'PUT', url: '/api/secrets/anthropic', payload: { key: 'sk-ant-SECRET123' } });
  expect(put.statusCode).toBe(204);
  const s = await app.inject({ method: 'GET', url: '/api/state' });
  expect(s.json().hasApiKey).toBe(true);
  expect(s.body).not.toContain('SECRET123');
});

test('settings are validated', async () => {
  const { app } = setup();
  expect((await app.inject({ method: 'PUT', url: '/api/settings', payload: { capUsd: 100 } })).statusCode).toBe(400);
  expect((await app.inject({ method: 'PUT', url: '/api/settings', payload: { runTime: '9am' } })).statusCode).toBe(400);
  expect((await app.inject({ method: 'PUT', url: '/api/settings', payload: { model: 'gpt-x' } })).statusCode).toBe(400);
  const live = await app.inject({ method: 'PUT', url: '/api/settings', payload: { mode: 'live' } });
  expect(live.statusCode).toBe(400);
  expect(live.json().error).toBe('Connect your Etsy shop first');
  const ok = await app.inject({ method: 'PUT', url: '/api/settings', payload: { capUsd: 5, runTime: '07:30' } });
  expect(ok.json()).toMatchObject({ capUsd: 5, runTime: '07:30' });
});

test('approve and send back go through', async () => {
  const { app, repo } = setup();
  const a = seedDraft(repo), b = seedDraft(repo);
  expect((await app.inject({ method: 'POST', url: `/api/drafts/${a}/approve`, payload: {} })).statusCode).toBe(200);
  expect(repo.getDraft(a)?.status).toBe('exported');
  const empty = await app.inject({ method: 'POST', url: `/api/drafts/${b}/send-back`, payload: { note: '' } });
  expect(empty.statusCode).toBe(400);
  expect(empty.json().error).toBe('Tell the agents what to change');
  await app.inject({ method: 'POST', url: `/api/drafts/${b}/send-back`, payload: { note: 'warmer colors' } });
  expect(repo.getDraft(b)?.status).toBe('sent_back');
});

test('draft photos are served', async () => {
  const { app, repo } = setup();
  const id = seedDraft(repo);
  const r = await app.inject({ method: 'GET', url: `/api/drafts/${id}/photo/1` });
  expect(r.statusCode).toBe(200);
  expect(r.headers['content-type']).toBe('image/png');
  expect((await app.inject({ method: 'GET', url: `/api/drafts/${id}/photo/9` })).statusCode).toBe(404);
});

test('chat returns the agent reply', async () => {
  const { app } = setup();
  const r = await app.inject({ method: 'POST', url: '/api/chat', payload: { agent: 'scout', text: 'hi' } });
  expect(r.json()).toEqual({ reply: 'hello' });
  expect((await app.inject({ method: 'POST', url: '/api/chat', payload: { agent: 'nobody', text: 'hi' } })).statusCode).toBe(400);
});

test('sales CSV import counts new rows', async () => {
  const { app } = setup();
  const csv = 'Sale Date,Item Name,Listing ID,Order ID,Item Total\n11/20/2026,Planner,1,2,6.50\n';
  const r = await app.inject({ method: 'POST', url: '/api/sales/import', payload: { csv } });
  expect(r.json()).toEqual({ added: 1 });
});

test('bus events reach WebSocket clients', async () => {
  const { app, bus } = setup();
  await app.listen({ host: '127.0.0.1', port: 0 });
  const port = (app.server.address() as any).port;
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  await new Promise(r => ws.once('open', r));
  const got = new Promise<any>(r => ws.once('message', d => r(JSON.parse(String(d)))));
  bus.emit({ type: 'draft_ready', draftId: 7 });
  expect(await got).toEqual({ type: 'draft_ready', draftId: 7 });
  ws.close();
});

test('state reports agent statuses from the bus', async () => {
  const { app, bus } = setup();
  bus.emit({ type: 'agent_status', agent: 'maker', status: 'working', task: 'Designing' });
  const s = (await app.inject({ method: 'GET', url: '/api/state' })).json();
  expect(s.agents.maker).toEqual({ status: 'working', task: 'Designing' });
  expect(s.settings.capUsd).toBe(5);
  expect(s.etsyConnected).toBe(false);
});

test('requests from another website are refused', async () => {
  const { app, repo, runs } = setup();
  await app.inject({ method: 'PUT', url: '/api/secrets/anthropic', payload: { key: 'sk-ant-test' } });
  const id = seedDraft(repo);
  const evil = { origin: 'https://evil.example' };
  expect((await app.inject({ method: 'POST', url: `/api/drafts/${id}/approve`, headers: evil, payload: {} })).statusCode).toBe(403);
  expect((await app.inject({ method: 'POST', url: '/api/run', headers: evil, payload: {} })).statusCode).toBe(403);
  expect(repo.getDraft(id)?.status).toBe('pending');
  expect(runs).toHaveLength(0);
});

test('a form-style post without JSON is refused', async () => {
  const { app, repo } = setup();
  const id = seedDraft(repo);
  const r = await app.inject({ method: 'POST', url: `/api/drafts/${id}/approve`, headers: { 'content-type': 'text/plain' }, payload: 'x' });
  expect(r.statusCode).toBe(415);
  expect(repo.getDraft(id)?.status).toBe('pending');
});

test('a foreign Host header is refused (DNS rebinding)', async () => {
  const { app } = setup();
  expect((await app.inject({ method: 'GET', url: '/api/state', headers: { host: 'evil.example:4747' } })).statusCode).toBe(403);
  expect((await app.inject({ method: 'GET', url: '/api/state', headers: { host: '127.0.0.1:4747' } })).statusCode).toBe(200);
});

test('the app itself can still post', async () => {
  const { app, repo } = setup();
  const id = seedDraft(repo);
  const r = await app.inject({ method: 'POST', url: `/api/drafts/${id}/approve`, headers: { origin: 'http://127.0.0.1:4747' }, payload: {} });
  expect(r.statusCode).toBe(200);
});

test('another website cannot open the live event stream', async () => {
  const { app } = setup();
  await app.listen({ host: '127.0.0.1', port: 0 });
  const port = (app.server.address() as any).port;
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { origin: 'https://evil.example' });
  const status = await new Promise<number>(r => { ws.on('unexpected-response', (_q, res) => r(res.statusCode!)); ws.on('open', () => r(101)); });
  expect(status).toBe(403);
});

describe('shopify routes', () => {
  const shopify = (over: any = {}): any => ({ shopName: async () => 'PawsEase', getProduct: async () => null, setPrices: async () => {}, ...over });
  const post = (app: FastifyInstance, url: string, payload: any = {}) => app.inject({ method: 'POST', url, payload });

  test('saving the token marks the store connected and never returns it', async () => {
    const { app, repo } = setup({ shopify: shopify() });
    expect((await app.inject({ method: 'PUT', url: '/api/secrets/shopify', payload: { token: 'shpat_SECRETTOKEN' } })).statusCode).toBe(204);
    const s = await app.inject({ method: 'GET', url: '/api/state' });
    expect(s.json().shopifyConnected).toBe(true);
    expect(s.body).not.toContain('SECRETTOKEN');
    expect(getSettings(repo).shopify.connectedAt).not.toBeNull();
  });

  test('Client ID and secret are saved, never returned, and both are required', async () => {
    const { app } = setup();
    expect((await app.inject({ method: 'PUT', url: '/api/secrets/shopify', payload: { clientId: 'abc1234567890' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PUT', url: '/api/secrets/shopify', payload: { clientId: 'abc1234567890', clientSecret: 'shpss_TOPSECRET99' } })).statusCode).toBe(204);
    const s = await app.inject({ method: 'GET', url: '/api/state' });
    expect(s.json().shopifyConnected).toBe(true);
    expect(s.body).not.toContain('TOPSECRET');
  });

  test('test connection returns the shop name or the error', async () => {
    expect((await post(setup({ shopify: shopify() }).app, '/api/shopify/test')).json()).toEqual({ shopName: 'PawsEase' });
    const bad = await post(setup({ shopify: shopify({ shopName: async () => { throw new Error('Shopify rejected the access token'); } }) }).app, '/api/shopify/test');
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toBe('Shopify rejected the access token');
  });

  test('approving a proposal for a deleted product returns the clear error', async () => {
    const { app, repo } = setup({ shopify: shopify() });
    const id = repo.insertProposal({ kind: 'cleanup', productGid: 'gid://p/1', productTitle: 'Bed', before: { options: [] }, after: {} });
    const r = await post(app, `/api/shopify/proposals/${id}/approve`);
    expect(r.statusCode).toBe(400);
    expect(r.json().error).toBe('This product no longer exists in Shopify');
    expect((await app.inject({ method: 'GET', url: '/api/shopify/proposals' })).json()).toHaveLength(1);
  });

  test('shopify settings are validated', async () => {
    const { app } = setup({ shopify: shopify() });
    const r = await app.inject({ method: 'PUT', url: '/api/settings', payload: { shopify: { floor: 2.5, multiplier: 2.0 } } });
    expect(r.statusCode).toBe(400);
    const ok = await app.inject({ method: 'PUT', url: '/api/settings', payload: { shopify: { multiplier: 2.5, autoPricing: false } } });
    expect(ok.json().shopify).toMatchObject({ multiplier: 2.5, floor: 1.8, autoPricing: false });
  });

  test('weekly and check runs pass their steps and refuse while running', async () => {
    const seen: any[] = [];
    const { app, setRunning } = setup({ shopify: shopify(), run: async (o?: any) => { seen.push(o); } });
    await app.inject({ method: 'PUT', url: '/api/secrets/anthropic', payload: { key: 'sk-ant-x' } });
    expect((await post(app, '/api/weekly/run')).statusCode).toBe(202);
    expect((await post(app, '/api/shopify/check')).statusCode).toBe(202);
    expect((await post(app, '/api/shopify/check', { existing: true })).statusCode).toBe(202);
    expect(seen).toEqual([{ steps: ['weekly'], forceWeekly: true }, { steps: ['cleanup'], includeExisting: false }, { steps: ['cleanup'], includeExisting: true }]);
    setRunning(true);
    expect((await post(app, '/api/weekly/run')).statusCode).toBe(409);
  });

  test('marketing items can be listed and marked posted; price changes can be undone', async () => {
    const calls: any[] = [];
    const { app, repo } = setup({ shopify: shopify({ setPrices: async (...a: any[]) => { calls.push(a); },
      getProduct: async () => ({ id: 'p', title: 'Brush', variants: [{ id: 'v', title: '', price: '22.00', unitCost: null }] }) }) });
    repo.insertContentItems('2026-W49', [{ kind: 'pin', payload: { title: 'T' } }]);
    const items = (await app.inject({ method: 'GET', url: '/api/marketing' })).json();
    expect(items.week).toBe('2026-W49');
    await post(app, `/api/marketing/${items.items[0].id}/posted`);
    expect(repo.listContentItems()[0].posted).toBe(true);
    const pc = repo.addPriceChange({ productGid: 'p', variantGid: 'v', oldPrice: '20.00', newPrice: '22.00', reason: 'r' });
    expect((await post(app, `/api/shopify/price-changes/${pc}/undo`)).statusCode).toBe(200);
    expect(calls[0]).toEqual(['p', [{ variantId: 'v', price: '20.00' }]]);
  });

  test('chat passes the store through', async () => {
    const { app } = setup({ shopify: shopify(), llm: { run: async (o: any) => ({ text: o.system.includes('PawsEase') ? 'shopify' : 'etsy', parsed: undefined }) } as any });
    expect((await post(app, '/api/chat', { agent: 'scout', text: 'hi', store: 'shopify' })).json()).toEqual({ reply: 'shopify' });
    expect((await post(app, '/api/chat', { agent: 'scout', text: 'hi' })).json()).toEqual({ reply: 'etsy' });
  });
});
