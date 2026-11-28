import { test, expect, afterEach } from 'vitest';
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
