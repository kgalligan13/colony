import { defineConfig } from 'vitest/config';
import { existsSync } from 'node:fs';
// In the cloud build container Playwright's own browser download isn't available; use the preinstalled one.
const env: Record<string, string> = existsSync('/opt/pw-browsers/chromium') ? { CHROMIUM_PATH: '/opt/pw-browsers/chromium' } : {};
export default defineConfig({ test: { include: ['tests/**/*.test.ts'], testTimeout: 60000, env } });
