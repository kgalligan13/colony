import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { Llm } from '../../llm/client';
import type { ContentItem, ContentKind } from '../../types';
import type { ShopProduct } from '../../shopify/client';
import { findBannedPhrase } from '../../shopify/copy';
import { systemPrompt, shopOf, type ShopRef } from '../prompts';
import { trimAtWord } from './lister';
import type { WeeklyReport } from './analyst';

const Out = z.object({
  pins: z.array(z.object({ title: z.string(), description: z.string(), imageUrl: z.string(), board: z.string(), productHandle: z.string() })),
  slideshows: z.array(z.object({ slides: z.array(z.string()), caption: z.string(), hashtags: z.array(z.string()), imageUrls: z.array(z.string()), productHandle: z.string() })),
  googleTitles: z.array(z.object({ productGid: z.string(), suggested: z.string() })),
  ads: z.array(z.object({ productGid: z.string(), primaryText: z.string(), headline: z.string() })),
  outreach: z.array(z.object({ message: z.string() })),
});
export type PackItem = { kind: ContentKind; payload: Record<string, unknown> };

/** The weekly content pack. Prepared for the owner to post by hand; nothing is published. */
export async function contentPack(llm: Llm, products: ShopProduct[], report: WeeklyReport | null, shopName: string | ShopRef, domain: string,
  instructions: string[], log: (t: string) => void): Promise<PackItem[]> {
  const active = products.filter(p => p.status === 'ACTIVE');
  const byHandle = new Map(active.map(p => [p.handle, p]));
  const byGid = new Map(active.map(p => [p.id, p]));
  const bestTitles = new Set(report?.best.map(b => b.title) ?? []);
  const featured = (report?.best.length ? active.filter(p => bestTitles.has(p.title)) : [...active].sort((a, b) => b.createdAt.localeCompare(a.createdAt))).slice(0, 2);

  const { parsed } = await llm.run({
    agent: 'marketer', system: systemPrompt('marketer', instructions, 'shopify', shopName), schema: Out, maxTokens: 16000,
    messages: [{ role: 'user', content: `Prepare this week's marketing pack for ${shopOf(shopName).name}, a store selling ${shopOf(shopName).niche}. The owner can't film videos, so everything uses the store's photos.

Products (use only these handles, IDs and image URLs):
${active.map(p => `- ${p.title} | handle ${p.handle} | id ${p.id} | from $${p.variants[0]?.price ?? '?'} | images: ${p.imageUrls.slice(0, 6).join(' ')}`).join('\n')}
Featured this week: ${featured.map(p => p.title).join(', ')}

Make: 10 Pinterest pins (title ≤100, description ≤500, one image URL, a board name, product handle); 4 TikTok/Instagram photo slideshows
(5 short slide texts, caption, up to 10 hashtags, 3-5 image URLs of one product, product handle); a better Google Shopping title for every product
(≤150 characters, how people search); 3 ad texts for each featured product (primary text ≤125, headline ≤40); 3 friendly messages to small pet
creators (cat or dog accounts that fit the products) offering a free product for an honest video (≤600). Real situations only: no invented reviews, stories presented as true, health claims or fake discounts.` }],
  });
  const o = parsed!;
  const items: PackItem[] = [];
  const clean = (label: string, texts: string[]) => {
    const hit = findBannedPhrase(texts.join('\n'));
    if (hit) log(`Dropped a ${label}: "${hit}" breaks the store rules`);
    return !hit;
  };
  const link = (h: string) => `https://${domain}/products/${h}`;

  for (const p of o.pins.slice(0, 10)) {
    const prod = byHandle.get(p.productHandle);
    if (!prod) { log(`Dropped a pin for an unknown product (${p.productHandle})`); continue; }
    if (!prod.imageUrls.includes(p.imageUrl)) { log(`Dropped a pin that used a photo that is not one of the store's photos`); continue; }
    const payload = { title: trimAtWord(p.title, 100), description: trimAtWord(p.description, 500), imageUrl: p.imageUrl, board: p.board.trim(), link: link(prod.handle) };
    if (clean('pin', [payload.title, payload.description])) items.push({ kind: 'pin', payload });
  }
  for (const s of o.slideshows.slice(0, 4)) {
    const prod = byHandle.get(s.productHandle);
    if (!prod) { log(`Dropped a slideshow for an unknown product (${s.productHandle})`); continue; }
    if (!s.imageUrls.length || s.imageUrls.some(u => !prod.imageUrls.includes(u))) { log(`Dropped a slideshow that used a photo that is not one of the store's photos`); continue; }
    const payload = { slides: s.slides.slice(0, 5).map(t => trimAtWord(t, 150)), caption: trimAtWord(s.caption, 2000), hashtags: s.hashtags.slice(0, 10), imageUrls: s.imageUrls.slice(0, 5), link: link(prod.handle) };
    if (clean('slideshow', [...payload.slides, payload.caption])) items.push({ kind: 'slideshow', payload });
  }
  for (const g of o.googleTitles) {
    const prod = byGid.get(g.productGid);
    if (!prod) continue;
    const payload = { productGid: prod.id, current: prod.title, suggested: trimAtWord(g.suggested, 150) };
    if (clean('Google title', [payload.suggested])) items.push({ kind: 'google_title', payload });
  }
  const adsPer = new Map<string, number>();
  for (const a of o.ads) {
    const prod = byGid.get(a.productGid);
    if (!prod || (adsPer.get(prod.id) ?? 0) >= 3) continue;
    const payload = { productGid: prod.id, product: prod.title, primaryText: trimAtWord(a.primaryText, 125), headline: trimAtWord(a.headline, 40), link: link(prod.handle) };
    if (clean('ad', [payload.primaryText, payload.headline])) { items.push({ kind: 'ad', payload }); adsPer.set(prod.id, (adsPer.get(prod.id) ?? 0) + 1); }
  }
  for (const m of o.outreach.slice(0, 3)) {
    const payload = { message: trimAtWord(m.message, 600) };
    if (clean('creator message', [payload.message])) items.push({ kind: 'outreach', payload });
  }
  return items;
}

const LABEL: Record<ContentKind, string> = { pin: 'Pinterest pin', slideshow: 'Photo slideshow', google_title: 'Google Shopping title', ad: 'Ad text', outreach: 'Creator message' };

/** Plain-text copies of the pack, one file per item, in <dir>/<week>/. */
export function writePackFiles(items: ContentItem[], dir: string): void {
  const counts: Record<string, number> = {};
  for (const it of items) {
    const n = (counts[it.kind] = (counts[it.kind] ?? 0) + 1);
    const folder = join(dir, it.week);
    mkdirSync(folder, { recursive: true });
    const body = [LABEL[it.kind], '', ...Object.entries(it.payload).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(' | ') : v}`), ''].join('\n');
    writeFileSync(join(folder, `${it.kind}-${n}.txt`), body);
  }
}
