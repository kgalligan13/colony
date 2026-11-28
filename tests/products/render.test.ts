import { test, expect } from 'vitest';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { ProductSpec } from '../../server/products/spec';
import { renderProduct } from '../../server/products/render';

const sample: ProductSpec = {
  kind: 'weekly_planner', title: 'Undated Weekly Planner', subtitle: 'Plan your week in one calm page',
  palette: { paper: '#fbf8f2', ink: '#2b2a28', primary: '#6f8f9a', accent: '#e3a86b' },
  font: 'Nunito', pageCount: 4, labels: ['Top priorities', 'Notes', 'Habits'],
};

function pngSize(path: string) { const b = readFileSync(path); return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) }; }

test('renders A4 and Letter PDFs with the right page count and size, plus five 2000px photos', async () => {
  const out = mkdtempSync(join(tmpdir(), 'acr-r-'));
  const r = await renderProduct(sample, out);
  expect(r.pdfPaths).toHaveLength(2);
  const [a4, letter] = await Promise.all(r.pdfPaths.map(async p => PDFDocument.load(readFileSync(p))));
  expect(r.pdfPaths[0]).toMatch(/-A4\.pdf$/);
  expect(r.pdfPaths[1]).toMatch(/-Letter\.pdf$/);
  expect(a4.getPageCount()).toBe(4);
  expect(letter.getPageCount()).toBe(4);
  const s1 = a4.getPage(0).getSize(); expect(Math.abs(s1.width - 595)).toBeLessThanOrEqual(1); expect(Math.abs(s1.height - 842)).toBeLessThanOrEqual(1);
  const s2 = letter.getPage(0).getSize(); expect(Math.abs(s2.width - 612)).toBeLessThanOrEqual(1); expect(Math.abs(s2.height - 792)).toBeLessThanOrEqual(1);
  expect(r.imagePaths).toHaveLength(5);
  for (const p of r.imagePaths) { expect(existsSync(p)).toBe(true); expect(pngSize(p)).toEqual({ w: 2000, h: 2000 }); }
});

test('spec rejects a zero page count and a non-hex color', () => {
  expect(() => ProductSpec.parse({ ...sample, pageCount: 0 })).toThrow();
  expect(() => ProductSpec.parse({ ...sample, palette: { ...sample.palette, ink: 'black' } })).toThrow();
});

test.each(['habit_tracker', 'checklist', 'budget_tracker', 'meal_planner'] as const)('%s renders', async kind => {
  const out = mkdtempSync(join(tmpdir(), 'acr-r-'));
  const r = await renderProduct({ ...sample, kind, pageCount: 1 }, out);
  expect(r.pdfPaths).toHaveLength(2);
  expect(r.imagePaths).toHaveLength(5);
});

test('a missing browser gives a plain fix-it message', async () => {
  const { BrowserMissingError } = await import('../../server/products/render');
  const prev = process.env.CHROMIUM_PATH;
  process.env.CHROMIUM_PATH = '/nonexistent/chrome';
  try { await expect(renderProduct(sample, mkdtempSync(join(tmpdir(), 'acr-r-')))).rejects.toThrow(BrowserMissingError); }
  finally { process.env.CHROMIUM_PATH = prev; }
});
