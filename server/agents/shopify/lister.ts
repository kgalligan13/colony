import { z } from 'zod';
import { OutputError, type Llm } from '../../llm/client';
import type { ShopifySettings } from '../../types';
import type { CleanupChange, ShopProduct } from '../../shopify/client';
import { findBannedPhrase, sanitizeHtml } from '../../shopify/copy';
import { systemPrompt, shopOf, type ShopRef } from '../prompts';

const Out = z.object({
  title: z.string(), descriptionHtml: z.string(), productType: z.string(), tags: z.array(z.string()), seoTitle: z.string(), seoDescription: z.string(),
  optionRenames: z.array(z.object({ optionId: z.string(), name: z.string().optional(), values: z.array(z.object({ id: z.string(), name: z.string() })) })),
});

export const trimAtWord = (s: string, max: number): string => {
  const t = s.trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max + 1);
  const i = cut.lastIndexOf(' ');
  return (i > max * 0.5 ? cut.slice(0, i) : t.slice(0, max)).trim();
};

function tidy(o: z.infer<typeof Out>, p: ShopProduct, s: ShopifySettings): CleanupChange {
  const options = new Map(p.options.map(op => [op.id, new Set(op.values.map(v => v.id))]));
  const optionRenames = o.optionRenames
    .filter(r => options.has(r.optionId))
    .map(r => ({ optionId: r.optionId, ...(r.name ? { name: r.name.trim() } : {}), values: r.values.filter(v => options.get(r.optionId)!.has(v.id)).map(v => ({ id: v.id, name: v.name.trim() })) }))
    .filter(r => r.name || r.values.length);
  return {
    title: trimAtWord(o.title, 255), descriptionHtml: sanitizeHtml(o.descriptionHtml), productType: o.productType.trim(),
    tags: [...new Set(o.tags.map(t => t.trim().toLowerCase()))].filter(t => s.tagAllowlist.includes(t)),
    seoTitle: trimAtWord(o.seoTitle, 70), seoDescription: trimAtWord(o.seoDescription, 320), optionRenames,
  };
}

const textOf = (c: CleanupChange) => [c.title, c.descriptionHtml, c.seoTitle, c.seoDescription, ...c.optionRenames.flatMap(r => [r.name ?? '', ...r.values.map(v => v.name)])].join('\n');

/** Lister's cleanup proposal for one supplier-listed product. Prices are not part of it (pricing.ts owns prices). */
export async function proposeCleanup(llm: Llm, p: ShopProduct, s: ShopifySettings, shopName: string | ShopRef, instructions: string[], note?: string): Promise<CleanupChange> {
  const system = systemPrompt('lister', instructions, 'shopify', shopName);
  const messages: any[] = [{ role: 'user', content: `Clean up this product listing that came from the supplier.

Current title: ${p.title}
Current product type: ${p.productType || '(none)'}
Current description (supplier text, may contain claims we must not repeat): ${p.descriptionHtml.slice(0, 4000)}
Options (keep these IDs; you may rename the option and its values, e.g. "Good Coffee" -> "Coffee", "100cm" -> "39\\" (100 cm)"):
${p.options.map(o => `- ${o.id} "${o.name}": ${o.values.map(v => `${v.id} "${v.name}"`).join(', ')}`).join('\n')}
Allowed tags (choose any that fit): ${s.tagAllowlist.join(', ')}
${note ? `\nThe owner sent the last proposal back with this note. Fix it:\n${note}\n` : ''}
Write: a clear title (under 80 characters), a description in simple HTML (short intro, bullet list of real features, sizes if known), product type, tags, SEO title (max 70 characters) and SEO description (max 320). Don't mention prices or shipping times.` }];

  let out = (await llm.run({ agent: 'lister', system, schema: Out, messages })).parsed!;
  let change = tidy(out, p, s);
  const hit = findBannedPhrase(textOf(change));
  if (hit) {
    messages.push({ role: 'assistant', content: JSON.stringify(out) }, { role: 'user', content: `"${hit}" breaks the store rules (no health claims, fake reviews or fake urgency). Rewrite the whole listing without it.` });
    out = (await llm.run({ agent: 'lister', system, schema: Out, messages })).parsed!;
    change = tidy(out, p, s);
    const again = findBannedPhrase(textOf(change));
    if (again) throw new OutputError(`The listing still broke the store rules ("${again}")`);
  }
  return change;
}
