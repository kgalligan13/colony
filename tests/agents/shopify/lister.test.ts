import { test, expect } from 'vitest';
import { proposeCleanup } from '../../../server/agents/shopify/lister';
import { systemPrompt } from '../../../server/agents/prompts';
import { DEFAULT_SHOPIFY } from '../../../server/settings';
import { OutputError } from '../../../server/llm/client';
import { fakeLlm } from '../fakeLlm';
import type { ShopProduct } from '../../../server/shopify/client';

const product: ShopProduct = { id: 'gid://shopify/Product/1', title: 'Pet Bed Round Plush Cat Kennel', handle: 'bed', status: 'ACTIVE', createdAt: '2026-11-29T00:00:00Z',
  productType: 'Dog Beds', tags: [], descriptionHtml: '<p>supplier text</p>', seoTitle: null, seoDescription: null,
  options: [{ id: 'gid://shopify/ProductOption/9', name: 'Color', values: [{ id: 'gid://shopify/ProductOptionValue/5', name: 'Good Coffee' }] }],
  variants: [{ id: 'v1', title: 'Good Coffee', price: '30.00', unitCost: 12 }], imageUrls: [] };
const good = {
  title: 'Calming Donut Dog Bed', descriptionHtml: '<p>A soft round bed.</p>', productType: 'Dog Beds', tags: ['steam-brush', 'made-up-tag'],
  seoTitle: 'Calming Donut Dog Bed | PawsEase', seoDescription: 'A soft round bed with a raised rim.',
  optionRenames: [{ optionId: 'gid://shopify/ProductOption/9', name: 'Color', values: [{ id: 'gid://shopify/ProductOptionValue/5', name: 'Coffee' }] },
    { optionId: 'gid://shopify/ProductOption/404', values: [{ id: 'x', name: 'y' }] }],
};

test('shopify prompts describe the dog store, not Etsy printables', () => {
  const p = systemPrompt('lister', ['shorter titles'], 'shopify', 'PawsEase');
  expect(p).toContain('PawsEase');
  expect(p.toLowerCase()).toContain('dog');
  expect(p.toLowerCase()).not.toContain('printable');
  expect(p).toContain('shorter titles');
  expect(systemPrompt('lister', [])).toContain('printable');
});

test('filters tags to the allowlist and drops renames for unknown options', async () => {
  const { llm } = fakeLlm([good]);
  const c = await proposeCleanup(llm, product, DEFAULT_SHOPIFY, 'PawsEase', []);
  expect(c.tags).toEqual(['steam-brush']);
  expect(c.optionRenames).toEqual([{ optionId: 'gid://shopify/ProductOption/9', name: 'Color', values: [{ id: 'gid://shopify/ProductOptionValue/5', name: 'Coffee' }] }]);
});

test('drops renamed values that do not belong to the option', async () => {
  const { llm } = fakeLlm([{ ...good, optionRenames: [{ optionId: 'gid://shopify/ProductOption/9', values: [{ id: 'gid://shopify/ProductOptionValue/999', name: 'Nope' }] }] }]);
  const c = await proposeCleanup(llm, product, DEFAULT_SHOPIFY, 'PawsEase', []);
  expect(c.optionRenames).toEqual([]);
});

test('trims SEO fields to their limits at a word', async () => {
  const long = 'Calming donut dog bed with a soft raised rim for head and neck support in four sizes';
  const { llm } = fakeLlm([{ ...good, seoTitle: long, seoDescription: (long + ' ').repeat(6) }]);
  const c = await proposeCleanup(llm, product, DEFAULT_SHOPIFY, 'PawsEase', []);
  expect(c.seoTitle.length).toBeLessThanOrEqual(70);
  expect(c.seoTitle.endsWith(' ')).toBe(false);
  expect(c.seoDescription.length).toBeLessThanOrEqual(320);
});

test('retries once on a banned phrase, then gives up', async () => {
  const bad = { ...good, descriptionHtml: '<p>Relieves arthritis pain.</p>' };
  const { llm, calls } = fakeLlm([bad, bad]);
  await expect(proposeCleanup(llm, product, DEFAULT_SHOPIFY, 'PawsEase', [])).rejects.toThrow(OutputError);
  expect(calls).toHaveLength(2);
  expect(JSON.stringify(calls[1].messages)).toMatch(/arthritis/i);
});

test('passes the send-back note to the model', async () => {
  const { llm, calls } = fakeLlm([good]);
  await proposeCleanup(llm, product, DEFAULT_SHOPIFY, 'PawsEase', [], 'make the title shorter');
  expect(JSON.stringify(calls[0].messages)).toContain('make the title shorter');
});
