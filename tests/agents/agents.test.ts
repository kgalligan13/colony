import { test, expect, vi } from 'vitest';
import { openDb } from '../../server/db';
import { Repo } from '../../server/repo';
import { fakeLlm } from './fakeLlm';
import { isDuplicate, scout } from '../../server/agents/scout';
import { list, DISCLOSURE } from '../../server/agents/lister';
import { make } from '../../server/agents/maker';
import { analyze } from '../../server/agents/analyst';
import { systemPrompt } from '../../server/agents/prompts';
import { OutputError } from '../../server/llm/client';
import type { Idea } from '../../server/types';

vi.mock('../../server/products/render', () => ({ renderProduct: vi.fn(async () => ({ pdfPaths: ['a-A4.pdf', 'a-Letter.pdf'], imagePaths: ['1', '2', '3', '4', '5'].map(n => `photo-${n}.png`) })) }));

const repo = () => new Repo(openDb(':memory:'));
const idea: Idea = { id: 1, runId: 1, title: 'Undated ADHD Weekly Planner', niche: 'planners', keywords: ['adhd planner'], priceLowCents: 400, priceHighCents: 900, rationale: 'demand' };
import type { ProductSpec } from '../../server/products/spec';
const spec: ProductSpec = { kind: 'weekly_planner', title: 'Undated Weekly Planner', subtitle: 'Calm weeks', palette: { paper: '#fbf8f2', ink: '#2b2a28', primary: '#6f8f9a', accent: '#e3a86b' }, font: 'Nunito', pageCount: 4, labels: [] };
const tags = (n: number, len = 8) => Array.from({ length: n }, (_, i) => ('tag' + i).padEnd(len, 'x'));
const ideaOut = (title: string) => ({ title, niche: 'planners', keywords: ['k'], priceLowCents: 400, priceHighCents: 900, rationale: 'r' });

test('isDuplicate catches reordered titles and ignores different products', () => {
  expect(isDuplicate('Undated ADHD Weekly Planner', ['ADHD weekly planner undated'])).toBe(true);
  expect(isDuplicate('Meal Planner', ['Budget Tracker'])).toBe(false);
});

test('scout drops ideas that duplicate existing products or each other, and uses web search', async () => {
  const r = repo();
  const runId = r.startRun();
  const ideaId = r.insertIdea({ runId, ...ideaOut('Budget Tracker Printable') });
  r.insertProduct({ ideaId, spec: {}, pdfPaths: [], imagePaths: [] });
  const { llm, calls } = fakeLlm([{ ideas: [ideaOut('Printable Budget Tracker'), ideaOut('Kids Chore Chart'), ideaOut('Chore Chart Kids'), ideaOut('Meal Planner')] }]);
  const out = await scout(llm, r, 'notes', 3);
  expect(out.map(i => i.title)).toEqual(['Kids Chore Chart', 'Meal Planner']);
  expect(calls[0].tools?.some((t: any) => t.type === 'web_search_20260209')).toBe(true);
});

test('list output ends with the disclosure, has 13 tags of at most 20 chars, title at most 140', async () => {
  const { llm } = fakeLlm([{ title: 'T'.repeat(150), tags: tags(13), description: 'A calm planner.', priceCents: 650 }, { title: 'Undated Weekly Planner', tags: tags(13), description: 'A calm planner.', priceCents: 650 }]);
  const out = await list(llm, idea, spec);
  expect(out.description.endsWith(DISCLOSURE)).toBe(true);
  expect(out.tags).toHaveLength(13);
  expect(out.tags.every(t => t.length <= 20)).toBe(true);
  expect(out.title.length).toBeLessThanOrEqual(140);
});

test('list drops an over-long tag without retrying when 13 remain', async () => {
  const { llm, calls } = fakeLlm([{ title: 'Planner', tags: [...tags(13), 'x'.repeat(25)], description: 'D', priceCents: 650 }]);
  const out = await list(llm, idea, spec);
  expect(out.tags).toHaveLength(13);
  expect(calls).toHaveLength(1);
});

test('list fails with OutputError when tags are still short after one retry', async () => {
  const short = { title: 'Planner', tags: tags(10), description: 'D', priceCents: 650 };
  const { llm, calls } = fakeLlm([short, short]);
  await expect(list(llm, idea, spec)).rejects.toThrow(OutputError);
  expect(calls).toHaveLength(2);
});

test('list keeps the disclosure only once and clamps price', async () => {
  const { llm } = fakeLlm([{ title: 'Planner', tags: tags(13), description: `Nice.\n\n${DISCLOSURE}`, priceCents: 99999 }]);
  const out = await list(llm, idea, spec);
  expect(out.description.split(DISCLOSURE)).toHaveLength(2);
  expect(out.priceCents).toBe(5000);
});

test('make passes the revision note and returns rendered files', async () => {
  const { llm, calls } = fakeLlm([spec]);
  const out = await make(llm, idea, '/tmp/x', 'use warmer colors');
  expect(JSON.stringify(calls[0].messages)).toContain('use warmer colors');
  expect(out.imagePaths).toHaveLength(5);
  expect(out.spec.kind).toBe('weekly_planner');
});

test('make rejects a spec that fails validation', async () => {
  const { llm } = fakeLlm([{ ...spec, pageCount: 0 }]);
  await expect(make(llm, idea, '/tmp/x')).rejects.toThrow(OutputError);
});

test('analyze with no sales says so without calling the model', async () => {
  const { llm, calls } = fakeLlm([]);
  expect(await analyze(llm, repo())).toMatch(/no sales/i);
  expect(calls).toHaveLength(0);
});

test('analyze with sales asks the model', async () => {
  const r = repo();
  r.upsertSale({ receiptId: 1, listingId: 2, title: 'Planner', amountCents: 650, soldAt: new Date().toISOString() });
  const { llm, calls } = fakeLlm([{ notes: 'Planners sell.' }]);
  expect(await analyze(llm, r)).toBe('Planners sell.');
  expect(JSON.stringify(calls[0].messages)).toContain('Planner');
});

test('system prompts include active instructions', () => {
  expect(systemPrompt('scout', ['focus on planners'])).toContain('focus on planners');
});
