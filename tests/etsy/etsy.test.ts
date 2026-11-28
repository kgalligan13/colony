import { test, expect } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../../server/db';
import { Repo } from '../../server/repo';
import { authUrl, exchangeCode, refreshIfNeeded } from '../../server/etsy/oauth';
import { createEtsy } from '../../server/etsy/client';
import { importSoldOrdersCsv } from '../../server/etsy/sales';
import type { Draft, Product } from '../../server/types';

type Call = { url: string; method: string; headers: Record<string, string>; body: any };
function fakeFetch(responses: { status?: number; json: any }[]) {
  const calls: Call[] = [];
  const fn = async (url: any, init: any = {}) => {
    calls.push({ url: String(url), method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body });
    const r = responses.shift() ?? { json: {} };
    return new Response(JSON.stringify(r.json), { status: r.status ?? 200, headers: { 'content-type': 'application/json' } });
  };
  return { fn: fn as typeof fetch, calls };
}
const cfg = { keystring: 'KEY', sharedSecret: 'SECRET', redirectUri: 'http://127.0.0.1:4747/api/etsy/callback' };
const tokens = { access_token: '1.abc', refresh_token: '1.ref', expires_at: Date.now() + 3600_000 };

test('authUrl uses PKCE S256 and all four scopes', () => {
  const a = authUrl(cfg);
  const u = new URL(a.url);
  expect(u.searchParams.get('code_challenge_method')).toBe('S256');
  expect(u.searchParams.get('client_id')).toBe('KEY');
  expect(u.searchParams.get('scope')!.split(' ').sort()).toEqual(['listings_r', 'listings_w', 'shops_r', 'transactions_r']);
  expect(u.searchParams.get('state')).toBe(a.state);
  expect(a.verifier.length).toBeGreaterThanOrEqual(43);
});

test('exchangeCode posts the code and verifier and returns tokens with an expiry', async () => {
  const f = fakeFetch([{ json: { access_token: '1.a', refresh_token: '1.r', expires_in: 3600 } }]);
  const t = await exchangeCode(cfg, 'CODE', 'VERIFIER', f.fn);
  expect(t.access_token).toBe('1.a');
  expect(t.expires_at).toBeGreaterThan(Date.now());
  const body = new URLSearchParams(f.calls[0].body);
  expect(body.get('grant_type')).toBe('authorization_code');
  expect(body.get('code_verifier')).toBe('VERIFIER');
});

test('refreshIfNeeded only refreshes near expiry', async () => {
  const f = fakeFetch([{ json: { access_token: '1.new', refresh_token: '1.r2', expires_in: 3600 } }]);
  expect(await refreshIfNeeded(tokens, cfg, f.fn)).toBe(tokens);
  const t = await refreshIfNeeded({ ...tokens, expires_at: Date.now() + 10_000 }, cfg, f.fn);
  expect(t.access_token).toBe('1.new');
  expect(new URLSearchParams(f.calls[0].body).get('grant_type')).toBe('refresh_token');
});

function product(): { d: Draft; p: Product } {
  const dir = mkdtempSync(join(tmpdir(), 'acr-etsy-'));
  const file = (n: string) => { const p = join(dir, n); writeFileSync(p, 'x'); return p; };
  return {
    d: { id: 1, productId: 1, title: 'Planner', tags: ['a', 'b'], description: 'D', priceCents: 650, status: 'approved', note: null, etsyListingId: null },
    p: { id: 1, ideaId: 1, spec: {}, pdfPaths: [file('a-A4.pdf'), file('a-Letter.pdf')], imagePaths: [1, 2, 3, 4, 5].map(n => file(`photo-${n}.png`)) },
  };
}
const etsy = (fn: typeof fetch) => createEtsy({ keystring: 'KEY', sharedSecret: 'SECRET', shopId: 42, taxonomyId: 2078, tokens: async () => tokens }, fn);

test('publishListing creates, uploads 2 files and 5 images, then activates', async () => {
  const f = fakeFetch([{ json: { listing_id: 999 } }]);
  const { d, p } = product();
  expect(await etsy(f.fn).publishListing(d, p)).toBe(999);
  const steps = f.calls.map(c => `${c.method} ${new URL(c.url).pathname}`);
  expect(steps).toEqual([
    'POST /v3/application/shops/42/listings',
    'POST /v3/application/shops/42/listings/999/files', 'POST /v3/application/shops/42/listings/999/files',
    ...Array(5).fill('POST /v3/application/shops/42/listings/999/images'),
    'PATCH /v3/application/shops/42/listings/999',
  ]);
  expect(f.calls[0].headers['x-api-key']).toBe('KEY:SECRET');
  expect(f.calls[0].headers.Authorization).toBe('Bearer 1.abc');
  const create = new URLSearchParams(f.calls[0].body);
  expect(create.get('type')).toBe('download');
  expect(create.get('price')).toBe('6.50');
  expect(create.get('who_made')).toBe('i_did');
  expect(new URLSearchParams(f.calls.at(-1)!.body).get('state')).toBe('active');
});

test('an Etsy error on create surfaces Etsy\'s message', async () => {
  const f = fakeFetch([{ status: 401, json: { error: 'invalid_token' } }]);
  const { d, p } = product();
  await expect(etsy(f.fn).publishListing(d, p)).rejects.toThrow(/invalid_token/);
});

test('syncReceipts upserts transactions once', async () => {
  const page = { count: 1, results: [{ receipt_id: 7, create_timestamp: 1764300000, transactions: [{ listing_id: 999, title: 'Planner', price: { amount: 650, divisor: 100 }, quantity: 1 }] }] };
  const repo = new Repo(openDb(':memory:'));
  const f = fakeFetch([{ json: page }, { json: page }]);
  const e = etsy(f.fn);
  expect(await e.syncReceipts(repo, '2025-01-01T00:00:00.000Z')).toBe(1);
  expect(await e.syncReceipts(repo, '2025-01-01T00:00:00.000Z')).toBe(0);
  expect(repo.salesSince('2025-01-01T00:00:00.000Z')[0]).toMatchObject({ listingId: 999, amountCents: 650 });
});

test('importSoldOrdersCsv reads Etsy\'s sold order items export once', () => {
  const csv = `Sale Date,Item Name,Buyer,Quantity,Price,Listing ID,Order ID,Item Total
11/20/2026,"Undated Planner, PDF",x,1,6.50,999,111,6.50
11/21/2026,Chore Chart,y,1,4.75,998,112,4.75
11/22/2026,Meal Planner,z,1,4.50,997,113,4.50
`;
  const repo = new Repo(openDb(':memory:'));
  expect(importSoldOrdersCsv(repo, csv)).toBe(3);
  expect(importSoldOrdersCsv(repo, csv)).toBe(0);
  expect(repo.salesSince('2026-01-01T00:00:00.000Z').map(s => s.title)).toContain('Undated Planner, PDF');
});

test('publishListing reports the new listing id and resumes an existing listing on retry', async () => {
  const { d, p } = product();
  const f = fakeFetch([{ json: { listing_id: 999 } }]);
  let created = 0;
  await etsy(f.fn).publishListing(d, p, id => { created = id; });
  expect(created).toBe(999);
  const g = fakeFetch([]);
  expect(await etsy(g.fn).publishListing({ ...d, etsyListingId: 999 }, p)).toBe(999);
  expect(g.calls.some(c => c.method === 'POST' && new URL(c.url).pathname === '/v3/application/shops/42/listings')).toBe(false);
});
