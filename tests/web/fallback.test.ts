import { test, expect } from 'vitest';
import { withFallback } from '../../web/scene/fallback';

test('returns the real studio when it can be created', () => {
  const real = { kind: 'real' };
  expect(withFallback(() => real, () => ({ kind: 'stub' }))).toBe(real);
});

test('returns the stand-in when 3D is unavailable, and reports why', () => {
  let reason = '';
  const out = withFallback(() => { throw new Error('WebGL not supported'); }, err => { reason = err.message; return { kind: 'stub' }; });
  expect(out).toEqual({ kind: 'stub' });
  expect(reason).toBe('WebGL not supported');
});
