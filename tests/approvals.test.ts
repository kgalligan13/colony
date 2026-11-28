import { test, expect } from 'vitest';
import { mkdtempSync, writeFileSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db';
import { Repo } from '../server/repo';
import { EventBus } from '../server/events';
import { approve, sendBack } from '../server/approvals';
import { setSettings } from '../server/settings';
import { DISCLOSURE } from '../server/agents/lister';
import type { BusEvent } from '../server/types';

function setup() {
  const repo = new Repo(openDb(':memory:'));
  const bus = new EventBus(repo);
  const events: BusEvent[] = []; bus.on(e => events.push(e));
  const src = mkdtempSync(join(tmpdir(), 'acr-src-'));
  const pdfs = ['p-A4.pdf', 'p-Letter.pdf'].map(f => { const p = join(src, f); writeFileSync(p, '%PDF'); return p; });
  const imgs = [1, 2, 3, 4, 5].map(n => { const p = join(src, `photo-${n}.png`); writeFileSync(p, 'png'); return p; });
  const runId = repo.startRun();
  const ideaId = repo.insertIdea({ runId, title: 'Planner', niche: 'n', keywords: [], priceLowCents: 1, priceHighCents: 2, rationale: '' });
  const productId = repo.insertProduct({ ideaId, spec: {}, pdfPaths: pdfs, imagePaths: imgs });
  const draftId = repo.insertDraft({ productId, title: 'Undated Weekly Planner', tags: ['planner', 'weekly'], description: `Nice.\n\n${DISCLOSURE}`, priceCents: 650 });
  const exportsDir = mkdtempSync(join(tmpdir(), 'acr-exp-'));
  return { repo, bus, events, draftId, exportsDir };
}

test('practice approval exports files, photos and listing text', async () => {
  const { repo, bus, draftId, exportsDir, events } = setup();
  const d = await approve({ repo, bus, exportsDir }, draftId);
  expect(d.status).toBe('exported');
  const [folder] = readdirSync(exportsDir);
  expect(folder).toMatch(/^\d{4}-\d{2}-\d{2}-undated-weekly-planner$/);
  expect(readdirSync(join(exportsDir, folder, 'files'))).toHaveLength(2);
  expect(readdirSync(join(exportsDir, folder, 'photos'))).toHaveLength(5);
  const txt = readFileSync(join(exportsDir, folder, 'listing.txt'), 'utf8');
  expect(txt).toContain('Price: $6.50');
  expect(txt).toContain('Tags: planner, weekly');
  expect(txt).toContain(DISCLOSURE);
  expect(events).toContainEqual({ type: 'draft_resolved', draftId, decision: 'approved' });
});

test('approving twice is refused', async () => {
  const { repo, bus, draftId, exportsDir } = setup();
  await approve({ repo, bus, exportsDir }, draftId);
  await expect(approve({ repo, bus, exportsDir }, draftId)).rejects.toThrow('This draft was already handled');
});

test('send back needs a note, then stores it', () => {
  const { repo, bus, draftId, events } = setup();
  expect(() => sendBack({ repo, bus }, draftId, '  ')).toThrow('Tell the agents what to change');
  const d = sendBack({ repo, bus }, draftId, 'brighter colors');
  expect(d).toMatchObject({ status: 'sent_back', note: 'brighter colors' });
  expect(events).toContainEqual({ type: 'draft_resolved', draftId, decision: 'sent_back' });
});

test('live approval publishes and stores the listing id', async () => {
  const { repo, bus, draftId, exportsDir } = setup();
  setSettings(repo, { mode: 'live' });
  const d = await approve({ repo, bus, exportsDir, publish: async () => 123 }, draftId);
  expect(d).toMatchObject({ status: 'published', etsyListingId: 123 });
});

test('a failed publish keeps the draft in the queue, remembers the Etsy listing, and logs why', async () => {
  const { repo, bus, draftId, exportsDir, events } = setup();
  setSettings(repo, { mode: 'live' });
  const publish = async (_d: any, _p: any, onCreated?: (id: number) => void) => { onCreated?.(555); throw new Error('Etsy said: invalid taxonomy'); };
  await expect(approve({ repo, bus, exportsDir, publish }, draftId)).rejects.toThrow('Etsy said: invalid taxonomy');
  expect(repo.getDraft(draftId)).toMatchObject({ status: 'pending', etsyListingId: 555 });
  expect(events.some(e => e.type === 'draft_resolved')).toBe(false);
  expect(events.some(e => e.type === 'log' && e.text.includes('Etsy said: invalid taxonomy'))).toBe(true);
});

test('retrying a publish passes the saved listing id so Etsy is not given a duplicate', async () => {
  const { repo, bus, draftId, exportsDir } = setup();
  setSettings(repo, { mode: 'live' });
  repo.updateDraft(draftId, { etsyListingId: 555 });
  let seen: number | null = null;
  const d = await approve({ repo, bus, exportsDir, publish: async (dr: any) => { seen = dr.etsyListingId; return 555; } }, draftId);
  expect(seen).toBe(555);
  expect(d.status).toBe('published');
});

test('a failed export keeps the draft in the queue', async () => {
  const { repo, bus, draftId, events } = setup();
  const blocker = join(mkdtempSync(join(tmpdir(), 'acr-b-')), 'a-file');
  writeFileSync(blocker, 'not a folder'); // exporting under a file fails
  await expect(approve({ repo, bus, exportsDir: blocker }, draftId)).rejects.toThrow();
  expect(repo.getDraft(draftId)?.status).toBe('pending');
  expect(events.some(e => e.type === 'draft_resolved')).toBe(false);
});

test('live approval without an Etsy connection fails clearly and leaves the draft pending', async () => {
  const { repo, bus, draftId, exportsDir } = setup();
  setSettings(repo, { mode: 'live' });
  await expect(approve({ repo, bus, exportsDir }, draftId)).rejects.toThrow('Connect your Etsy shop in Settings first');
  expect(repo.getDraft(draftId)?.status).toBe('pending');
});

test('a double click cannot publish twice', async () => {
  const { repo, bus, draftId, exportsDir } = setup();
  setSettings(repo, { mode: 'live' });
  let calls = 0;
  const publish = async () => { calls++; await new Promise(r => setTimeout(r, 20)); return 1; };
  const first = approve({ repo, bus, exportsDir, publish }, draftId);
  await expect(approve({ repo, bus, exportsDir, publish }, draftId)).rejects.toThrow('This draft is already being approved');
  await first;
  expect(calls).toBe(1);
});
