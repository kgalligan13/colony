import { createHash, randomBytes } from 'node:crypto';

// NOTE: written from knowledge of Etsy Open API v3; developers.etsy.com was unreachable from the build
// environment. Check these against https://developers.etsy.com/documentation/essentials/authentication.
export const AUTHORIZE_URL = 'https://www.etsy.com/oauth/connect';
export const TOKEN_URL = 'https://api.etsy.com/v3/public/oauth/token';
export const SCOPES = ['listings_r', 'listings_w', 'shops_r', 'transactions_r'];

export interface EtsyTokens { access_token: string; refresh_token: string; expires_at: number }
export interface OAuthCfg { keystring: string; redirectUri: string }

const b64url = (b: Buffer) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export function authUrl(cfg: OAuthCfg): { url: string; state: string; verifier: string } {
  const verifier = b64url(randomBytes(48));
  const state = b64url(randomBytes(16));
  const challenge = b64url(createHash('sha256').update(verifier).digest());
  const u = new URL(AUTHORIZE_URL);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('client_id', cfg.keystring);
  u.searchParams.set('redirect_uri', cfg.redirectUri);
  u.searchParams.set('scope', SCOPES.join(' '));
  u.searchParams.set('state', state);
  u.searchParams.set('code_challenge', challenge);
  u.searchParams.set('code_challenge_method', 'S256');
  return { url: u.toString(), state, verifier };
}

async function tokenRequest(params: Record<string, string>, fetchFn: typeof fetch): Promise<EtsyTokens> {
  const res = await fetchFn(TOKEN_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params).toString() });
  const json: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Etsy sign-in failed: ${json.error_description ?? json.error ?? res.status}`);
  return { access_token: json.access_token, refresh_token: json.refresh_token, expires_at: Date.now() + (json.expires_in ?? 3600) * 1000 };
}

export function exchangeCode(cfg: OAuthCfg, code: string, verifier: string, fetchFn: typeof fetch = fetch): Promise<EtsyTokens> {
  return tokenRequest({ grant_type: 'authorization_code', client_id: cfg.keystring, redirect_uri: cfg.redirectUri, code, code_verifier: verifier }, fetchFn);
}

/** Refresh when the access token has less than 5 minutes left. */
export async function refreshIfNeeded(tokens: EtsyTokens, cfg: OAuthCfg, fetchFn: typeof fetch = fetch): Promise<EtsyTokens> {
  if (tokens.expires_at - Date.now() > 5 * 60_000) return tokens;
  return tokenRequest({ grant_type: 'refresh_token', client_id: cfg.keystring, refresh_token: tokens.refresh_token }, fetchFn);
}
