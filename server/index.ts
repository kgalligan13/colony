import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { openDb } from './db';
import { Repo } from './repo';
import { EventBus } from './events';
import { createLlm, type Llm } from './llm/client';
import { getSettings, readShopifyCreds } from './settings';
import { createTokenSource } from './shopify/token';
import { createShopify } from './shopify/client';
import { runPipeline, recoverStaleRuns, isRunning, RunInProgressError, type RunOpts } from './pipeline';
import { buildServer, etsyFromSecrets, DEFAULT_PATHS } from './routes';
import { startScheduler } from './scheduler';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const paths = DEFAULT_PATHS(root);
const repo = new Repo(openDb(join(paths.dataDir, 'app.db')));
const bus = new EventBus(repo);

const stale = recoverStaleRuns(repo);
if (stale) bus.emit({ type: 'log', text: 'A run was interrupted when the app stopped. It was marked failed.' });

// FAKE_LLM=1 swaps in canned replies so the app can be tried without an API key or spending money.
const fake = process.env.FAKE_LLM === '1' || process.argv.includes('--demo');
const shopify = fake ? (await import('./shopify/fake')).createFakeShopify()
  : (() => {
    const domain = () => getSettings(repo).shopify.domain;
    const tokens = createTokenSource({ domain, creds: () => readShopifyCreds(paths.dataDir) });
    return createShopify({ domain, token: () => tokens.get(), onAuthFailure: () => tokens.invalidate() });
  })();
const llm: Llm = fake ? (await import('./llm/fake')).createFakeLlm() : createLlm({ repo, bus, dataDir: paths.dataDir });

async function run(opts: RunOpts = {}) {
  if ((opts.steps ?? ['etsy']).includes('etsy') && getSettings(repo).etsyEnabled && getSettings(repo).mode === 'live') {
    const etsy = etsyFromSecrets(paths.dataDir);
    if (etsy) {
      try {
        const n = await etsy.syncReceipts(repo, new Date(Date.now() - 30 * 86400_000).toISOString());
        if (n) bus.emit({ type: 'log', text: `Pulled ${n} new sale${n === 1 ? '' : 's'} from Etsy` });
      } catch (e) { bus.emit({ type: 'log', text: `Couldn't read sales from Etsy: ${(e as Error).message}` }); }
    }
  }
  return runPipeline({ llm, repo, bus, productsDir: paths.productsDir, shopify, marketingDir: join(root, 'marketing') }, opts);
}

const scheduler = startScheduler({
  runTime: getSettings(repo).runTime,
  onTick: () => run().catch(e => { if (!(e instanceof RunInProgressError)) throw e; bus.emit({ type: 'log', text: 'Skipped the scheduled run because one is already going' }); }),
});

const app = buildServer({
  repo, bus, llm, dataDir: paths.dataDir, exportsDir: paths.exportsDir, run, isRunning, shopify,
  hasKey: fake ? () => true : undefined,
  onRunTimeChange: t => scheduler.reschedule(t),
  staticDir: paths.staticDir, // served when built (npm run build); npm run dev uses Vite instead
});

await app.listen({ host: '127.0.0.1', port: Number(process.env.PORT ?? 4747) });
console.log(`Agent Control Room is running at http://127.0.0.1:${process.env.PORT ?? 4747}${fake ? ' (fake agents, no API calls)' : ''}`);
