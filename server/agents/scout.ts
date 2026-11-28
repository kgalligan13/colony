import { z } from 'zod';
import type { Llm } from '../llm/client';
import type { Repo } from '../repo';
import type { Idea } from '../types';
import { systemPrompt } from './prompts';

const IdeaOut = z.object({
  title: z.string(), niche: z.string(), keywords: z.array(z.string()),
  priceLowCents: z.number().int(), priceHighCents: z.number().int(), rationale: z.string(),
});
const ScoutOut = z.object({ ideas: z.array(IdeaOut) });

const STOP = new Set(['a', 'an', 'the', 'and', 'or', 'for', 'of', 'to', 'with', 'in', 'printable', 'pdf', 'digital', 'download']);
const words = (s: string) => new Set(s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(w => w && !STOP.has(w)));

/** True when `title` shares at least 60% of its meaningful words (Jaccard) with any existing title. */
export function isDuplicate(title: string, existing: string[]): boolean {
  const a = words(title);
  return existing.some(e => {
    const b = words(e);
    const inter = [...a].filter(w => b.has(w)).length;
    const union = new Set([...a, ...b]).size;
    return union > 0 && inter / union >= 0.6;
  });
}

export async function scout(llm: Llm, repo: Repo, notes: string, max = 3): Promise<Omit<Idea, 'id' | 'runId'>[]> {
  const existing = repo.allProductTitles();
  const { parsed } = await llm.run({
    agent: 'scout',
    system: systemPrompt('scout', repo.activeInstructions('scout')),
    tools: [{ type: 'web_search_20260209', name: 'web_search', max_uses: 5 }],
    schema: ScoutOut,
    messages: [{ role: 'user', content: `Find ${max + 2} printable product ideas for the shop.

Analyst's notes:
${notes}

Products the shop already has (don't repeat these):
${existing.length ? existing.map(t => `- ${t}`).join('\n') : '- none yet'}

Return the ideas as JSON.` }],
  });
  const kept: Omit<Idea, 'id' | 'runId'>[] = [];
  for (const i of parsed!.ideas) {
    if (isDuplicate(i.title, [...existing, ...kept.map(k => k.title)])) continue;
    kept.push(i);
    if (kept.length >= max) break;
  }
  return kept;
}
