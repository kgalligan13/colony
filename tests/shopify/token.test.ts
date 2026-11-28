import { test, expect } from 'vitest';
import { createTokenSource } from '../../server/shopify/token';
import { createShopify, ShopifyAuthError } from '../../server/shopify/client';

function fakeFetch(responses: { status?: number; json: any }[]) {
  const calls: { url: string; body: string }[] = [];
  const fn = (async (url: string, init: any) => {
    calls.push({ url, body: String(init?.body ?? '') });
    const r = responses.shift() ?? { json: {} };
    return { ok: (r.status ?? 200) < 400, status: r.status ?? 200, json: async () => r.json } as any;
  }) as unknown as typeof fetch;
  return { fn, calls };
}

test('exchanges the Client ID and secret for a token, reuses it, and renews it near expiry', async () => {
  let t = 0;
  const f = fakeFetch([{ json: { access_token: 'tok1', expires_in: 86399 } }, { json: { access_token: 'tok2', expires_in: 86399 } }]);
  const src = createTokenSource({ domain: () => 'shop.myshopify.com', creds: () => ({ clientId: 'id-1234567890', clientSecret: 'shpss_secret123' }) }, f.fn, () => t);
  expect(await src.get()).toBe('tok1');
  expect(await src.get()).toBe('tok1');
  expect(f.calls).toHaveLength(1);
  expect(f.calls[0].url).toBe('https://shop.myshopify.com/admin/oauth/access_token');
  expect(new URLSearchParams(f.calls[0].body).get('grant_type')).toBe('client_credentials');
  t = 86399_000 - 5 * 60_000; // inside the last 10 minutes
  expect(await src.get()).toBe('tok2');
});

test('an old-style token is used as is; nothing saved means not connected', async () => {
  const f = fakeFetch([]);
  expect(await createTokenSource({ domain: () => 's.myshopify.com', creds: () => ({ token: 'shpat_x' }) }, f.fn).get()).toBe('shpat_x');
  expect(await createTokenSource({ domain: () => 's.myshopify.com', creds: () => null }, f.fn).get()).toBeNull();
  expect(f.calls).toHaveLength(0);
});

test('a wrong secret or the wrong organization gives a clear message', async () => {
  const creds = () => ({ clientId: 'id-1234567890', clientSecret: 'bad-secret-123' });
  const bad = fakeFetch([{ status: 400, json: { error: 'invalid_client' } }]);
  await expect(createTokenSource({ domain: () => 's.myshopify.com', creds }, bad.fn).get()).rejects.toThrow('Shopify rejected the Client ID or secret');
  const org = fakeFetch([{ status: 400, json: { error: 'shop_not_permitted', error_description: 'Client credentials cannot be performed on this shop.' } }]);
  await expect(createTokenSource({ domain: () => 's.myshopify.com', creds }, org.fn).get()).rejects.toBeInstanceOf(ShopifyAuthError);
});

test('when Shopify rejects an expired token, the client gets a fresh one and retries once', async () => {
  const tokens = ['old', 'new'];
  let invalidated = 0;
  const f = fakeFetch([{ status: 401, json: {} }, { json: { data: { shop: { name: 'PawsEase' } } } }]);
  const api = createShopify({ domain: 's.myshopify.com', token: async () => tokens[invalidated], onAuthFailure: () => { invalidated++; } }, f.fn);
  expect(await api.shopName()).toBe('PawsEase');
  expect(invalidated).toBe(1);
  const g = fakeFetch([{ status: 401, json: {} }, { status: 401, json: {} }]);
  await expect(createShopify({ domain: 's.myshopify.com', token: async () => 'x', onAuthFailure: () => {} }, g.fn).shopName()).rejects.toBeInstanceOf(ShopifyAuthError);
});
