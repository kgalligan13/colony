import { test, expect } from 'vitest';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { contentPack, writePackFiles } from '../../../server/agents/shopify/marketer';
import { fakeLlm } from '../fakeLlm';
import type { ShopProduct } from '../../../server/shopify/client';

const bed: ShopProduct = { id: 'gid://p/bed', title: 'Calming Donut Dog Bed', handle: 'calming-donut-dog-bed', status: 'ACTIVE', createdAt: '2026-11-01T00:00:00Z', productType: '', tags: [],
  descriptionHtml: '', seoTitle: null, seoDescription: null, options: [], variants: [{ id: 'v', title: 'x', price: '39.99', unitCost: 16 }], imageUrls: ['https://cdn.shopify.com/bed.jpg'] };
const pin = (over: any = {}) => ({ title: 'A cozy nap spot', description: 'Soft round bed for curling up.', imageUrl: 'https://cdn.shopify.com/bed.jpg', board: 'Senior dog comfort', productHandle: 'calming-donut-dog-bed', ...over });
const pack = (over: any = {}) => ({
  pins: [pin(), pin({ imageUrl: 'https://example.com/fake.jpg' }), pin({ description: 'This bed cures anxiety.' })],
  slideshows: [{ slides: ['1', '2', '3', '4', '5'], caption: 'Nap time.', hashtags: ['#seniordog'], imageUrls: ['https://cdn.shopify.com/bed.jpg'], productHandle: 'calming-donut-dog-bed' }],
  googleTitles: [{ productGid: 'gid://p/bed', suggested: 'Calming Donut Dog Bed – Plush Round Bed for Small & Medium Dogs' }],
  ads: [{ productGid: 'gid://p/bed', primaryText: 'A soft spot to curl up.', headline: 'Calming Donut Bed' }],
  outreach: [{ message: 'Hi! Would your pup like to try our donut bed for free in exchange for an honest video?' }],
  ...over,
});

test('drops items with unknown images or banned phrases, keeps the rest, and logs why', async () => {
  const { llm } = fakeLlm([pack()]);
  const logs: string[] = [];
  const items = await contentPack(llm, [bed], null, 'PawsEase', 'w7x0g3-pg.myshopify.com', [], t => logs.push(t));
  const pins = items.filter(i => i.kind === 'pin');
  expect(pins).toHaveLength(1);
  expect(pins[0].payload).toMatchObject({ link: 'https://w7x0g3-pg.myshopify.com/products/calming-donut-dog-bed', imageUrl: 'https://cdn.shopify.com/bed.jpg' });
  expect(logs.some(l => l.includes('photo that is not one of the store'))).toBe(true);
  expect(logs.some(l => l.toLowerCase().includes('cures'))).toBe(true);
  expect(items.find(i => i.kind === 'google_title')?.payload).toMatchObject({ productGid: 'gid://p/bed', current: 'Calming Donut Dog Bed' });
  expect(items.filter(i => i.kind === 'slideshow')).toHaveLength(1);
  expect(items.filter(i => i.kind === 'ad')).toHaveLength(1);
  expect(items.filter(i => i.kind === 'outreach')).toHaveLength(1);
});

test('trims long fields at a word boundary', async () => {
  const long = 'Soft round bed for curling up '.repeat(30);
  const { llm } = fakeLlm([pack({ pins: [pin({ description: long, title: long })] })]);
  const items = await contentPack(llm, [bed], null, 'PawsEase', 'shop.com', [], () => {});
  const p = items.find(i => i.kind === 'pin')!.payload as any;
  expect(p.title.length).toBeLessThanOrEqual(100);
  expect(p.description.length).toBeLessThanOrEqual(500);
  expect(p.description.endsWith(' ')).toBe(false);
});

test('writes one file per item', () => {
  const dir = mkdtempSync(join(tmpdir(), 'acr-mk-'));
  writePackFiles([{ id: 1, week: '2026-W48', kind: 'pin', payload: { title: 'T' }, posted: false }, { id: 2, week: '2026-W48', kind: 'ad', payload: { headline: 'H' }, posted: false }], dir);
  expect(readdirSync(join(dir, '2026-W48')).sort()).toEqual(['ad-1.txt', 'pin-1.txt']);
});
