import { existsSync, readFileSync, writeFileSync, mkdirSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import type { Repo } from './repo';
import type { Settings, ShopifySettings } from './types';
import { DEFAULT_NICHE } from './types';

export const DEFAULT_SHOPIFY: ShopifySettings = {
  domain: 'w7x0g3-pg.myshopify.com', multiplier: 2.3, floor: 1.8, ceilingUsd: 120, autoPricing: true,
  niche: DEFAULT_NICHE, tagAllowlist: ['steam-brush', 'pet-grooming', 'cat-grooming', 'dog-grooming', 'deshedding'], feePct: 3, feeFixedUsd: 0.3, connectedAt: null,
};
export const DEFAULT_SETTINGS: Settings = { etsyEnabled: false, mode: 'practice', capUsd: 5, model: 'claude-opus-5-5', effort: 'medium', runTime: '09:00', shopify: DEFAULT_SHOPIFY };

export function getSettings(repo: Repo): Settings {
  const raw = repo.getSetting('settings');
  const saved = raw ? JSON.parse(raw) : {};
  return { ...DEFAULT_SETTINGS, ...saved, shopify: { ...DEFAULT_SHOPIFY, ...(saved.shopify ?? {}) } };
}
export function setSettings(repo: Repo, patch: Partial<Settings>): Settings {
  const cur = getSettings(repo);
  const next = { ...cur, ...patch, shopify: { ...cur.shopify, ...(patch.shopify ?? {}) } };
  repo.putSetting('settings', JSON.stringify(next));
  return next;
}

export interface EtsySecrets { keystring: string; sharedSecret: string; shopId: number; taxonomyId?: number; tokens?: { access_token: string; refresh_token: string; expires_at: number } }
export interface Secrets { anthropicKey?: string; shopifyToken?: string; shopifyClient?: { clientId: string; clientSecret: string }; etsy?: EtsySecrets; etsyPkce?: { state: string; verifier: string } }

const file = (dir: string) => join(dir, 'secrets.json');
export function readSecrets(dir: string): Secrets {
  return existsSync(file(dir)) ? JSON.parse(readFileSync(file(dir), 'utf8')) : {};
}
export function writeSecrets(dir: string, patch: Partial<Secrets>): void {
  mkdirSync(dir, { recursive: true });
  const next = { ...readSecrets(dir), ...patch };
  writeFileSync(file(dir), JSON.stringify(next, null, 2), { mode: 0o600 });
  chmodSync(file(dir), 0o600);
}
export const readApiKey = (dir: string): string | null => readSecrets(dir).anthropicKey ?? null;
export const writeApiKey = (dir: string, key: string): void => writeSecrets(dir, { anthropicKey: key });
export const readShopifyToken = (dir: string): string | null => readSecrets(dir).shopifyToken ?? null;
/** The saved Shopify sign-in: a Dev Dashboard app's Client ID and secret, or an old admin-created app's token. */
export function readShopifyCreds(dir: string): { clientId: string; clientSecret: string } | { token: string } | null {
  const s = readSecrets(dir);
  if (s.shopifyClient?.clientId && s.shopifyClient.clientSecret) return s.shopifyClient;
  return s.shopifyToken ? { token: s.shopifyToken } : null;
}
export const writeShopifyClient = (dir: string, clientId: string, clientSecret: string): void =>
  writeSecrets(dir, { shopifyClient: { clientId, clientSecret }, shopifyToken: undefined });
export const writeShopifyToken = (dir: string, token: string): void => writeSecrets(dir, { shopifyToken: token });
