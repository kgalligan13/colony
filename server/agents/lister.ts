import { z } from 'zod';
import { OutputError, type Llm } from '../llm/client';
import type { Idea } from '../types';
import type { ProductSpec } from '../products/spec';
import { systemPrompt } from './prompts';

export const DISCLOSURE = 'Designed with the help of AI tools and reviewed by the shop owner before listing.';
const ListerOut = z.object({ title: z.string(), tags: z.array(z.string()), description: z.string(), priceCents: z.number().int() });
type ListerOut = z.infer<typeof ListerOut>;

const cleanTags = (tags: string[]) => [...new Set(tags.map(t => t.trim().toLowerCase()).filter(t => t.length > 0 && t.length <= 20))];

function problems(o: ListerOut): string[] {
  const p: string[] = [];
  if (o.title.length > 140) p.push(`The title is ${o.title.length} characters; it must be at most 140.`);
  if (cleanTags(o.tags).length < 13) p.push(`Only ${cleanTags(o.tags).length} usable tags; give exactly 13 distinct tags of at most 20 characters each.`);
  return p;
}

export async function list(llm: Llm, idea: Idea, spec: ProductSpec, revisionNote?: string, instructions: string[] = []):
  Promise<{ title: string; tags: string[]; description: string; priceCents: number }> {
  const messages: any[] = [{ role: 'user', content: `Write the Etsy listing for this printable.

Product: ${spec.title} (${spec.kind.replace('_', ' ')}), ${spec.pageCount} page(s), A4 and US Letter PDFs.
Subtitle: ${spec.subtitle}
Idea and audience: ${idea.title} — ${idea.rationale}
Search terms to target: ${idea.keywords.join(', ')}
Competitor prices: ${idea.priceLowCents}–${idea.priceHighCents} US cents.
${revisionNote ? `\nThe shop owner sent the last version back with this note. Fix it:\n${revisionNote}\n` : ''}
Don't include the AI disclosure line; it's added automatically.` }];
  const system = systemPrompt('lister', instructions);

  let out = (await llm.run({ agent: 'lister', system, schema: ListerOut, messages })).parsed!;
  const issues = problems(out);
  if (issues.length) {
    messages.push({ role: 'assistant', content: JSON.stringify(out) }, { role: 'user', content: `Please fix these and return the full listing again:\n${issues.join('\n')}` });
    out = (await llm.run({ agent: 'lister', system, schema: ListerOut, messages })).parsed!;
  }
  const tags = cleanTags(out.tags);
  if (tags.length < 13) throw new OutputError(`The listing had only ${tags.length} usable tags`);

  let title = out.title.trim();
  if (title.length > 140) title = title.slice(0, 140).replace(/\s+\S*$/, '');
  const body = out.description.replace(DISCLOSURE, '').trim();
  return { title, tags: tags.slice(0, 13), description: `${body}\n\n${DISCLOSURE}`, priceCents: Math.min(5000, Math.max(100, Math.round(out.priceCents))) };
}
