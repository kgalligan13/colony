import { z } from 'zod';
import { OutputError, type Llm } from '../llm/client';
import type { Idea } from '../types';
import { FONTS, PRODUCT_KINDS, ProductSpec } from '../products/spec';
import { renderProduct } from '../products/render';
import { systemPrompt } from './prompts';

// The model fills a loose shape; ProductSpec then enforces the real limits.
const MakerOut = z.object({
  kind: z.enum(PRODUCT_KINDS), title: z.string(), subtitle: z.string(),
  palette: z.object({ paper: z.string(), ink: z.string(), primary: z.string(), accent: z.string() }),
  font: z.enum(FONTS), pageCount: z.number().int(), labels: z.array(z.string()),
});

export async function make(llm: Llm, idea: Idea, outDir: string, revisionNote?: string, instructions: string[] = []):
  Promise<{ spec: ProductSpec; pdfPaths: string[]; imagePaths: string[] }> {
  const { parsed } = await llm.run({
    agent: 'maker',
    system: systemPrompt('maker', instructions),
    schema: MakerOut,
    messages: [{ role: 'user', content: `Design this product.

Idea: ${idea.title}
Niche: ${idea.niche}
Why it should sell: ${idea.rationale}
Search terms: ${idea.keywords.join(', ')}
${revisionNote ? `\nThe shop owner sent the last version back with this note. Fix it:\n${revisionNote}\n` : ''}
Limits: title 3-60 characters, subtitle up to 80, colors as #rrggbb, pageCount 1-30, up to 20 labels of at most 40 characters.` }],
  });
  const spec = ProductSpec.safeParse(parsed);
  if (!spec.success) throw new OutputError(`The design didn't meet the limits: ${spec.error.issues.map(i => i.path.join('.') + ' ' + i.message).join('; ')}`);
  const files = await renderProduct(spec.data, outDir);
  return { spec: spec.data, ...files };
}
