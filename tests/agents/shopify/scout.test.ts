import { test, expect } from 'vitest';
import { cjSearchUrl, productIdeas } from '../../../server/agents/shopify/scout';
import { fakeLlm } from '../fakeLlm';

test('CJ search link', () => {
  expect(cjSearchUrl('Dog Anxiety Vest!')).toBe('https://www.cjdropshipping.com/search/dog+anxiety+vest.html');
});

test('ideas use web search, drop duplicates of existing products and get CJ links', async () => {
  const idea = (title: string) => ({ title, why: 'demand', searchTerms: [title.toLowerCase()], targetPriceUsd: 29.99 });
  const { llm, calls } = fakeLlm([{ ideas: [idea('Calming Donut Dog Bed Large'), idea('Dog Anxiety Vest'), idea('Elevated Dog Bowl Stand')] }]);
  const out = await productIdeas(llm, ['Calming Donut Dog Bed'], null, [], 'PawsEase');
  expect(out.map(i => i.title)).toEqual(['Dog Anxiety Vest', 'Elevated Dog Bowl Stand']);
  expect(out[0].cjSearchUrl).toBe('https://www.cjdropshipping.com/search/dog+anxiety+vest.html');
  expect(calls[0].tools?.some((t: any) => t.type === 'web_search_20260209')).toBe(true);
});
