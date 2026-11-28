import { ShopifyAuthError } from './client';

/** What the owner saved: a Dev Dashboard app's Client ID and secret (current Shopify), or an old admin-created app's token. */
export type ShopifyCreds = { clientId: string; clientSecret: string } | { token: string } | null;

/**
 * Turns a Client ID and secret into an Admin API token with Shopify's client credentials grant.
 * Tokens last 24 hours; this keeps one and gets a fresh one 10 minutes before it runs out (or when Shopify rejects it).
 */
export function createTokenSource(cfg: { domain: () => string; creds: () => ShopifyCreds }, fetchFn: typeof fetch = fetch, now = () => Date.now()) {
  let cached: { token: string; expiresAt: number; key: string } | null = null;

  return {
    async get(): Promise<string | null> {
      const c = cfg.creds();
      if (!c) return null;
      if ('token' in c) return c.token;
      const key = `${cfg.domain()}|${c.clientId}|${c.clientSecret}`;
      if (cached && cached.key === key && now() < cached.expiresAt - 10 * 60_000) return cached.token;
      const res = await fetchFn(`https://${cfg.domain()}/admin/oauth/access_token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: new URLSearchParams({ grant_type: 'client_credentials', client_id: c.clientId, client_secret: c.clientSecret }).toString(),
      });
      const json: any = await res.json().catch(() => ({}));
      if (!res.ok || !json.access_token) {
        const detail = `${json.error ?? ''} ${json.error_description ?? ''}`;
        if (/shop_not_permitted/i.test(detail)) throw new ShopifyAuthError('Shopify says this app belongs to a different organization than the store. Create the app from your store\'s own Shopify admin (Settings → Apps → Develop apps).');
        if (res.status === 400 || res.status === 401 || /invalid_client|unauthorized/i.test(detail))
          throw new ShopifyAuthError('Shopify rejected the Client ID or secret. Check both, and that the app is installed on your store.');
        if (res.status === 404) throw new ShopifyAuthError('Shopify couldn\'t find that store address. Check it in Settings → Shopify.');
        throw new Error(`Shopify sign-in failed (${res.status})`);
      }
      cached = { token: json.access_token, expiresAt: now() + Number(json.expires_in ?? 86399) * 1000, key };
      return cached.token;
    },
    /** Forget the current token (Shopify rejected it), so the next call gets a new one. */
    invalidate() { cached = null; },
  };
}
