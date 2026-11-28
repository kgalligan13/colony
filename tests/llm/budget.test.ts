import { test, expect } from 'vitest';
import { openDb } from '../../server/db';
import { Repo } from '../../server/repo';
import { todaySpendUsd, assertUnderCap, CapReachedError } from '../../server/llm/budget';
import { DEFAULT_SETTINGS } from '../../server/settings';

const cost = (repo: Repo, usd: number, at: Date) => repo.addCost({ agent: 'scout', model: 'claude-opus-5-5', inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, usd, at: at.toISOString() });
const noon = new Date(2026, 10, 28, 12, 0, 0);

test('spend from yesterday does not count', () => {
  const repo = new Repo(openDb(':memory:'));
  cost(repo, 5, new Date(2026, 10, 27, 23, 59, 0));
  cost(repo, 1.25, new Date(2026, 10, 28, 0, 1, 0));
  expect(todaySpendUsd(repo, noon)).toBeCloseTo(1.25);
});

test('at the cap throws CapReachedError', () => {
  const repo = new Repo(openDb(':memory:'));
  cost(repo, 3, new Date(2026, 10, 28, 9, 0, 0));
  expect(() => assertUnderCap(repo, DEFAULT_SETTINGS, noon)).toThrow(CapReachedError);
});

test('just under the cap is fine', () => {
  const repo = new Repo(openDb(':memory:'));
  cost(repo, 2.99, new Date(2026, 10, 28, 9, 0, 0));
  expect(() => assertUnderCap(repo, DEFAULT_SETTINGS, noon)).not.toThrow();
});
