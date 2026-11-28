import { z } from 'zod';
import type { Llm } from '../../llm/client';
import { isDuplicate } from '../scout';
import { systemPrompt, shopOf, type ShopRef } from '../prompts';
import type { WeeklyReport } from './analyst';

export interface ProductIdea { title: string; why: string; searchTerms: string[]; targetPriceUsd: number; cjSearchUrl: string }

export const cjSearchUrl = (terms: string): string =>
  `https://www.cjdropshipping.com/search/${terms.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').trim().split(/\s+/).join('+')}.html`;

const Out = z.object({ ideas: z.array(z.object({ title: z.string(), why: z.string(), searchTerms: z.array(z.string()), targetPriceUsd: z.number() })) });

/** 3–5 new product ideas for the store. Ideas only: the owner lists them from CJ by hand. */
export async function productIdeas(llm: Llm, existingTitles: string[], report: WeeklyReport | null, instructions: string[], shopName: string | ShopRef): Promise<ProductIdea[]> {
  const { parsed } = await llm.run({
    agent: 'scout', system: systemPrompt('scout', instructions, 'shopify', shopName), schema: Out,
    tools: [{ type: 'web_search_20260209', name: 'web_search', max_uses: 5 }],
    messages: [{ role: 'user', content: `Suggest 5 new products that fit the store (${shopOf(shopName).niche}), that its customers are buying now, and that a dropshipping supplier like CJ is likely to stock.
The store already sells: ${existingTitles.join('; ') || 'nothing yet'}
${report ? `This week: best sellers ${report.best.map(b => b.title).join(', ') || 'none'}; no sales in 28 days: ${report.noSales28.join(', ') || 'none'}.` : ''}
For each: a short product title, why it should sell (one sentence), 2-3 search terms, and a target retail price in US dollars.` }],
  });
  const kept: ProductIdea[] = [];
  for (const i of parsed!.ideas) {
    if (isDuplicate(i.title, [...existingTitles, ...kept.map(k => k.title)])) continue;
    kept.push({ ...i, cjSearchUrl: cjSearchUrl(i.searchTerms[0] ?? i.title) });
    if (kept.length >= 5) break;
  }
  return kept;
}
