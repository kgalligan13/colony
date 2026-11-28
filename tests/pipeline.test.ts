import { test, expect, vi, beforeEach } from 'vitest';
import { openDb } from '../server/db';
import { Repo } from '../server/repo';
import { setSettings } from '../server/settings';
import { EventBus } from '../server/events';
import { runPipeline, recoverStaleRuns, RunInProgressError } from '../server/pipeline';
import { CapReachedError } from '../server/llm/budget';
import { RefusalError, MissingKeyError } from '../server/llm/client';
import type { BusEvent } from '../server/types';
import { fakeLlm } from './agents/fakeLlm';

const agents = vi.hoisted(() => ({ analyze: vi.fn(), scout: vi.fn(), make: vi.fn(), list: vi.fn() }));
vi.mock('../server/agents/analyst', () => ({ analyze: agents.analyze }));
vi.mock('../server/agents/scout', () => ({ scout: agents.scout }));
vi.mock('../server/agents/maker', () => ({ make: agents.make }));
vi.mock('../server/agents/lister', () => ({ list: agents.list }));

const ideaOut = (title: string) => ({ title, niche: 'n', keywords: ['k'], priceLowCents: 400, priceHighCents: 900, rationale: 'r' });
const spec = { kind: 'checklist', title: 'X' };
const listing = (title: string) => ({ title, tags: Array(13).fill('t'), description: 'd', priceCents: 500 });

beforeEach(() => {
  vi.resetAllMocks();
  agents.analyze.mockResolvedValue('notes');
  agents.scout.mockResolvedValue([ideaOut('Chore Chart'), ideaOut('Meal Planner')]);
  agents.make.mockImplementation(async (_l: any, idea: any) => ({ spec: { ...spec, title: idea.title }, pdfPaths: ['a.pdf', 'b.pdf'], imagePaths: ['1.png'] }));
  agents.list.mockImplementation(async (_l: any, idea: any) => listing(idea.title));
});

function setup(llmQueue: any[] = []) {
  const repo = new Repo(openDb(':memory:'));
  setSettings(repo, { etsyEnabled: true });
  const bus = new EventBus(repo);
  const events: BusEvent[] = []; bus.on(e => events.push(e));
  const { llm } = fakeLlm(llmQueue);
  return { repo, bus, events, deps: { llm, repo, bus, productsDir: '/tmp/acr-products' } };
}
const kinds = (events: BusEvent[]) => events.map(e => e.type === 'handoff' ? `handoff:${e.from}>${e.to}` : e.type === 'run' ? `run:${e.state}` : e.type);

test('a happy run makes one pending draft per idea, with events in order', async () => {
  const { deps, repo, events } = setup();
  const r = await runPipeline(deps);
  expect(r.drafts).toHaveLength(2);
  expect(repo.listDrafts('pending')).toHaveLength(2);
  const k = kinds(events);
  const order = ['run:started', 'handoff:scout>maker', 'handoff:maker>lister', 'handoff:lister>hub', 'draft_ready', 'draft_ready', 'run:finished'];
  let at = -1;
  for (const want of order) { const i = k.indexOf(want, at + 1); expect(i, want).toBeGreaterThan(at); at = i; }
  expect(events.filter(e => e.type === 'draft_ready')).toHaveLength(2);
  expect(repo.getRun(r.runId)?.status).toBe('finished');
});

test('a second concurrent run is rejected', async () => {
  const { deps } = setup();
  const first = runPipeline(deps);
  await expect(runPipeline(deps)).rejects.toThrow(RunInProgressError);
  await first;
});

test('hitting the cap during idea 2 keeps idea 1 and stops with the exact reason', async () => {
  const { deps, repo, events } = setup();
  agents.make.mockImplementationOnce(async (_l: any, idea: any) => ({ spec: { ...spec, title: idea.title }, pdfPaths: [], imagePaths: [] }))
    .mockRejectedValueOnce(new CapReachedError());
  await runPipeline(deps);
  expect(repo.listDrafts('pending')).toHaveLength(1);
  expect(events.at(-1)).toEqual({ type: 'run', state: 'stopped', reason: 'Stopped: daily spending limit reached' });
});

test('a refusal on idea 1 is skipped and idea 2 still produces a draft', async () => {
  const { deps, repo, events } = setup();
  agents.make.mockRejectedValueOnce(new RefusalError('nope'));
  await runPipeline(deps);
  expect(repo.listDrafts('pending').map(d => d.title)).toEqual(['Meal Planner']);
  expect(events.some(e => e.type === 'log' && e.text.startsWith('Skipped "Chore Chart"'))).toBe(true);
});

test('a missing key fails the run with that message', async () => {
  const { deps, events, repo } = setup();
  agents.analyze.mockRejectedValueOnce(new MissingKeyError());
  const r = await runPipeline(deps);
  expect(events.at(-1)).toEqual({ type: 'run', state: 'failed', reason: 'Add your Anthropic API key in Settings' });
  expect(repo.getRun(r.runId)?.status).toBe('failed');
});

test('sent-back drafts are revised before Scout runs', async () => {
  const { deps, repo } = setup([{ target: 'lister' }]);
  const runId = repo.startRun();
  const ideaId = repo.insertIdea({ runId, ...ideaOut('Old Planner') });
  const productId = repo.insertProduct({ ideaId, spec, pdfPaths: [], imagePaths: [] });
  const old = repo.insertDraft({ productId, ...listing('Old Planner') });
  repo.updateDraft(old, { status: 'sent_back', note: 'shorter title' });
  repo.finishRun(runId, 'finished');
  const order: string[] = [];
  agents.list.mockImplementation(async (_l: any, idea: any, _s: any, note?: string) => { order.push('list:' + (note ?? '')); return listing(idea.title); });
  agents.scout.mockImplementation(async () => { order.push('scout'); return []; });
  await runPipeline(deps);
  expect(order[0]).toBe('list:shorter title');
  expect(order).toContain('scout');
  expect(repo.getDraft(old)?.status).toBe('failed');
  expect(repo.listDrafts('pending').map(d => d.title)).toEqual(['Old Planner']);
});

test('recoverStaleRuns marks open runs failed', () => {
  const repo = new Repo(openDb(':memory:'));
  setSettings(repo, { etsyEnabled: true });
  const id = repo.startRun();
  expect(recoverStaleRuns(repo)).toBe(1);
  expect(repo.getRun(id)).toMatchObject({ status: 'failed', reason: 'server restarted' });
});

test('a missing browser stops the run instead of paying for every idea', async () => {
  const { BrowserMissingError } = await import('../server/products/render');
  const { deps, events } = setup();
  agents.make.mockRejectedValue(new BrowserMissingError());
  await runPipeline(deps);
  expect(agents.make).toHaveBeenCalledTimes(1);
  expect(events.at(-1)).toMatchObject({ type: 'run', state: 'failed', reason: expect.stringContaining('npx playwright install chromium') });
});
