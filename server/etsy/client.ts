import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import type { Repo } from '../repo';
import type { Draft, Product } from '../types';
import type { EtsyTokens } from './oauth';

// NOTE: endpoint paths and fields are written from knowledge of Etsy Open API v3 (developers.etsy.com was
// unreachable from the build environment). Verify before going live:
//  - x-api-key is "keystring:shared_secret" (Etsy's newer format); older apps used the keystring alone.
//  - createDraftListing required fields and the when_made value for undated digital items.
const API = 'https://api.etsy.com/v3/application';

export interface EtsyCfg { keystring: string; sharedSecret: string; shopId: number; taxonomyId?: number; tokens: () => Promise<EtsyTokens> }

export function createEtsy(cfg: EtsyCfg, fetchFn: typeof fetch = fetch) {
  async function call(method: string, path: string, body?: URLSearchParams | FormData): Promise<any> {
    const t = await cfg.tokens();
    const headers: Record<string, string> = { 'x-api-key': `${cfg.keystring}:${cfg.sharedSecret}`, Authorization: `Bearer ${t.access_token}` };
    if (body instanceof URLSearchParams) headers['Content-Type'] = 'application/x-www-form-urlencoded';
    const res = await fetchFn(`${API}${path}`, { method, headers, body: body instanceof URLSearchParams ? body.toString() : body });
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Etsy said: ${json.error ?? json.message ?? res.statusText ?? res.status}`);
    return json;
  }
  const upload = (field: string, path: string, extra: Record<string, string> = {}) => {
    const fd = new FormData();
    fd.append(field, new Blob([readFileSync(path)]), basename(path));
    for (const [k, v] of Object.entries(extra)) fd.append(k, v);
    return fd;
  };

  return {
    /** Create the listing as a draft, attach files and photos, then make it active. Returns the listing id. */
    async publishListing(d: Draft, p: Product, onCreated?: (listingId: number) => void): Promise<number> {
      if (!cfg.taxonomyId) throw new Error('Set the Etsy category number in Settings before going live');
      const s = cfg.shopId;
      // Resume an earlier attempt instead of creating a second listing. Files and photos are re-sent;
      // Etsy may keep duplicates from the failed attempt, which can be removed in Shop Manager.
      let id = d.etsyListingId ?? 0;
      if (!id) {
      const created = await call('POST', `/shops/${s}/listings`, new URLSearchParams({
        quantity: '999', title: d.title, description: d.description, price: (d.priceCents / 100).toFixed(2),
        who_made: 'i_did', when_made: 'made_to_order', taxonomy_id: String(cfg.taxonomyId), type: 'download',
        is_supply: 'false', tags: d.tags.join(','),
      }));
      id = created.listing_id;
      onCreated?.(id);
      }
      for (const [i, f] of p.pdfPaths.entries()) await call('POST', `/shops/${s}/listings/${id}/files`, upload('file', f, { name: basename(f), rank: String(i + 1) }));
      for (const [i, f] of p.imagePaths.entries()) await call('POST', `/shops/${s}/listings/${id}/images`, upload('image', f, { rank: String(i + 1) }));
      await call('PATCH', `/shops/${s}/listings/${id}`, new URLSearchParams({ state: 'active' }));
      return id;
    },

    /** Pull receipts since `sinceIso` into the sales table. Returns how many new sale lines were added. */
    async syncReceipts(repo: Repo, sinceIso: string): Promise<number> {
      let added = 0;
      const min = Math.floor(new Date(sinceIso).getTime() / 1000);
      for (let offset = 0; ; offset += 100) {
        const page = await call('GET', `/shops/${cfg.shopId}/receipts?min_created=${min}&limit=100&offset=${offset}`);
        for (const r of page.results ?? []) {
          for (const t of r.transactions ?? []) {
            const cents = Math.round((t.price.amount / t.price.divisor) * 100) * (t.quantity ?? 1);
            if (repo.upsertSale({ receiptId: r.receipt_id, listingId: t.listing_id, title: t.title, amountCents: cents, soldAt: new Date(r.create_timestamp * 1000).toISOString() })) added++;
          }
        }
        if (!page.results || page.results.length < 100) break;
      }
      return added;
    },
  };
}
