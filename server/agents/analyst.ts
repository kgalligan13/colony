import { z } from 'zod';
import type { Llm } from '../llm/client';
import type { Repo } from '../repo';
import { systemPrompt } from './prompts';

export const NO_SALES_NOTE = 'No sales data yet. Pick ideas with clear search demand and few strong competitors.';

export async function analyze(llm: Llm, repo: Repo): Promise<string> {
  const since = new Date(Date.now() - 28 * 86400_000).toISOString();
  const sales = repo.salesSince(since);
  if (!sales.length) return NO_SALES_NOTE;
  const byTitle = new Map<string, { count: number; cents: number }>();
  for (const s of sales) { const r = byTitle.get(s.title) ?? { count: 0, cents: 0 }; r.count++; r.cents += s.amountCents; byTitle.set(s.title, r); }
  const listed = repo.listDrafts().filter(d => d.status === 'published' || d.status === 'exported').map(d => d.title);
  const { parsed } = await llm.run({
    agent: 'analyst',
    system: systemPrompt('analyst', repo.activeInstructions('analyst')),
    schema: z.object({ notes: z.string() }),
    messages: [{ role: 'user', content: `Sales in the last 28 days:
${[...byTitle].map(([t, r]) => `- ${t}: ${r.count} sold, $${(r.cents / 100).toFixed(2)}`).join('\n')}

Listings in the shop:
${listed.length ? listed.map(t => `- ${t}`).join('\n') : '- (none recorded)'}

Write notes for Scout in under 120 words.` }],
  });
  return parsed!.notes;
}
