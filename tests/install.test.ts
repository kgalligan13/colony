import { test, expect } from 'vitest';
import { readFileSync } from 'node:fs';

// Packages that compile native code during `npm install` break on computers without build tools
// (and on Node versions too new to have prebuilt binaries).
const NEEDS_COMPILER = ['better-sqlite3', 'sqlite3', 'bcrypt', 'node-sass', 'canvas'];

test('installing the app never needs a compiler', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
  expect(deps.filter(d => NEEDS_COMPILER.includes(d))).toEqual([]);
});
