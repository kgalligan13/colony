import { test, expect } from 'vitest';
import { openDb, migrate } from '../server/db';
import { Repo } from '../server/repo';

function fresh() { return new Repo(openDb(':memory:')); }
function seedDraft(repo: Repo) {
  const runId = repo.startRun();
  const ideaId = repo.insertIdea({ runId, title: 'Weekly Planner', niche: 'planners', keywords: ['planner'], priceLowCents: 400, priceHighCents: 900, rationale: 'demand' });
  const productId = repo.insertProduct({ ideaId, spec: { kind: 'weekly_planner' }, pdfPaths: ['a.pdf'], imagePaths: ['1.png'] });
  return repo.insertDraft({ productId, title: 'T', tags: ['a', 'b'], description: 'D', priceCents: 650 });
}

test('migrations are idempotent', () => {
  const db = openDb(':memory:');
  expect(() => migrate(db)).not.toThrow();
});

test('draft round-trips with tags array and pending status', () => {
  const repo = fresh();
  const id = seedDraft(repo);
  const d = repo.getDraft(id)!;
  expect(d.tags).toEqual(['a', 'b']);
  expect(d.status).toBe('pending');
  expect(repo.getProduct(d.productId)!.pdfPaths).toEqual(['a.pdf']);
});

test('updateDraft patches fields', () => {
  const repo = fresh();
  const id = seedDraft(repo);
  repo.updateDraft(id, { status: 'sent_back', note: 'brighter colors' });
  expect(repo.getDraft(id)).toMatchObject({ status: 'sent_back', note: 'brighter colors' });
  expect(repo.listDrafts('sent_back').map(d => d.id)).toEqual([id]);
});

test('runningRun returns the open run', () => {
  const repo = fresh();
  const id = repo.startRun();
  expect(repo.runningRun()?.id).toBe(id);
  repo.finishRun(id, 'finished');
  expect(repo.runningRun()).toBeNull();
});

test('instructions and chats', () => {
  const repo = fresh();
  repo.addInstruction('scout', 'focus on planners');
  repo.addInstruction(null, 'no wedding items');
  expect(repo.activeInstructions('scout')).toEqual(['focus on planners', 'no wedding items']);
  expect(repo.activeInstructions('maker')).toEqual(['no wedding items']);
  for (let i = 0; i < 3; i++) repo.addChat('scout', 'user', 'm' + i);
  expect(repo.recentChats('scout', 2).map(c => c.text)).toEqual(['m1', 'm2']);
});

test('sales upsert ignores duplicates', () => {
  const repo = fresh();
  const row = { receiptId: 1, listingId: 2, title: 'P', amountCents: 650, soldAt: '2026-11-20T10:00:00.000Z' };
  expect(repo.upsertSale(row)).toBe(true);
  expect(repo.upsertSale(row)).toBe(false);
  expect(repo.salesSince('2026-11-01T00:00:00.000Z')).toHaveLength(1);
});
