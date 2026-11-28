import { test, expect } from 'vitest';
import { mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db';
import { Repo } from '../server/repo';
import { getSettings, setSettings, readApiKey, writeApiKey, readSecrets, writeSecrets } from '../server/settings';

test('settings defaults', () => {
  const repo = new Repo(openDb(':memory:'));
  expect(getSettings(repo)).toMatchObject({ mode: 'practice', capUsd: 5, model: 'claude-opus-5-5', effort: 'medium', runTime: '09:00' });
});

test('setSettings persists a partial patch', () => {
  const repo = new Repo(openDb(':memory:'));
  setSettings(repo, { capUsd: 5 });
  expect(getSettings(repo).capUsd).toBe(5);
  expect(getSettings(repo).mode).toBe('practice');
});

test('api key file is mode 600 and round-trips', () => {
  const dir = mkdtempSync(join(tmpdir(), 'acr-'));
  expect(readApiKey(dir)).toBeNull();
  writeApiKey(dir, 'sk-x');
  expect(statSync(join(dir, 'secrets.json')).mode & 0o777).toBe(0o600);
  expect(readApiKey(dir)).toBe('sk-x');
  writeSecrets(dir, { etsy: { keystring: 'k', sharedSecret: 's', shopId: 1 } });
  expect(readApiKey(dir)).toBe('sk-x');
  expect(readSecrets(dir).etsy?.shopId).toBe(1);
});

test('shopify token round-trips', async () => {
  const { readShopifyToken, writeShopifyToken } = await import('../server/settings');
  const dir = mkdtempSync(join(tmpdir(), 'acr-'));
  expect(readShopifyToken(dir)).toBeNull();
  writeShopifyToken(dir, 'shpat_x');
  expect(readShopifyToken(dir)).toBe('shpat_x');
});
