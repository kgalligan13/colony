import { existsSync, readFileSync, writeFileSync, mkdirSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import type { Repo } from './repo';
import type { Settings } from './types';

export const DEFAULT_SETTINGS: Settings = { mode: 'practice', capUsd: 3, model: 'claude-opus-5-5', effort: 'medium', runTime: '09:00' };

export function getSettings(repo: Repo): Settings {
  const raw = repo.getSetting('settings');
  return { ...DEFAULT_SETTINGS, ...(raw ? JSON.parse(raw) : {}) };
}
export function setSettings(repo: Repo, patch: Partial<Settings>): Settings {
  const next = { ...getSettings(repo), ...patch };
  repo.putSetting('settings', JSON.stringify(next));
  return next;
}

export interface EtsySecrets { keystring: string; sharedSecret: string; shopId: number; taxonomyId?: number; tokens?: { access_token: string; refresh_token: string; expires_at: number } }
export interface Secrets { anthropicKey?: string; etsy?: EtsySecrets; etsyPkce?: { state: string; verifier: string } }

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
