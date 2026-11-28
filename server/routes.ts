import Fastify, { type FastifyInstance } from 'fastify';
import websocket from '@fastify/websocket';
import fastifyStatic from '@fastify/static';
import { createReadStream, existsSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { Repo } from './repo';
import type { EventBus } from './events';
import type { Llm } from './llm/client';
import { AGENT_IDS, type AgentId, type AgentStatus } from './types';
import { getSettings, setSettings, readApiKey, writeApiKey, readSecrets, writeSecrets, readShopifyCreds, writeShopifyToken, writeShopifyClient } from './settings';
import type { ShopifyApi } from './shopify/client';
import { approveProposal, dismissProposal, sendBackProposal } from './shopify/approvals';
import { undoPriceChange } from './shopify/pricing';
import type { RunOpts } from './pipeline';
import { PRICES } from './llm/cost';
import { todaySpendUsd } from './llm/budget';
import { approve, sendBack } from './approvals';
import { chatWithAgent } from './chat';
import { importSoldOrdersCsv } from './etsy/sales';
import { authUrl, exchangeCode, refreshIfNeeded } from './etsy/oauth';
import { createEtsy } from './etsy/client';

export const ETSY_REDIRECT = 'http://127.0.0.1:4747/api/etsy/callback';

export interface ServerDeps {
  repo: Repo; bus: EventBus; llm: Llm; dataDir: string; exportsDir: string;
  run: (opts?: RunOpts) => Promise<unknown>; // starts a pipeline run (resolves when it ends)
  shopify?: ShopifyApi;
  isRunning: () => boolean;
  hasKey?: () => boolean;                 // defaults to "an API key is saved"
  onRunTimeChange?: (runTime: string) => void;
  staticDir?: string;
  fetchFn?: typeof fetch;
}

/** An Etsy client built from saved secrets, refreshing and saving tokens as needed. Null when not connected. */
export function etsyFromSecrets(dataDir: string, fetchFn: typeof fetch = fetch) {
  const e = readSecrets(dataDir).etsy;
  if (!e?.tokens) return null;
  return createEtsy({
    keystring: e.keystring, sharedSecret: e.sharedSecret, shopId: e.shopId, taxonomyId: e.taxonomyId,
    tokens: async () => {
      const cur = readSecrets(dataDir).etsy!;
      const next = await refreshIfNeeded(cur.tokens!, { keystring: cur.keystring, redirectUri: ETSY_REDIRECT }, fetchFn);
      if (next !== cur.tokens) writeSecrets(dataDir, { etsy: { ...cur, tokens: next } });
      return next;
    },
  }, fetchFn);
}

const ShopifyPatch = z.object({
  domain: z.string().regex(/^[a-z0-9-]+\.myshopify\.com$/, 'Use your store address ending in .myshopify.com'),
  niche: z.string().trim().min(3).max(200),
  multiplier: z.number().min(1.8).max(5), floor: z.number().min(1.5).max(3), ceilingUsd: z.number().min(20).max(1000),
  autoPricing: z.boolean(), tagAllowlist: z.array(z.string().trim().toLowerCase().regex(/^[a-z0-9-]{1,40}$/, 'Tags use letters, numbers and dashes')).max(20),
}).partial().strict();

const SettingsPatch = z.object({
  etsyEnabled: z.boolean(),
  mode: z.enum(['practice', 'live']),
  capUsd: z.number().min(0.5).max(50),
  model: z.string().refine(m => m in PRICES, 'Unknown model'),
  effort: z.enum(['low', 'medium', 'high']),
  runTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM'),
  shopify: ShopifyPatch,
}).partial().strict();

export function buildServer(deps: ServerDeps): FastifyInstance {
  const { repo, bus, dataDir } = deps;
  const app = Fastify({ logger: false });
  const hasKey = deps.hasKey ?? (() => readApiKey(dataDir) !== null);
  const fetchFn = deps.fetchFn ?? fetch;

  const agents = Object.fromEntries(AGENT_IDS.map(a => [a, { status: 'idle' as AgentStatus, task: '' }])) as Record<AgentId, { status: AgentStatus; task: string }>;
  bus.on(e => { if (e.type === 'agent_status') agents[e.agent] = { status: e.status, task: e.task }; });

  const fail = (reply: any, code: number, error: string) => reply.code(code).send({ error });

  // Only this computer's own pages may talk to the app. Binding to 127.0.0.1 is not enough: any website the
  // owner visits could otherwise send requests to it (cross-site requests and DNS rebinding).
  const LOCAL = new Set(['127.0.0.1', 'localhost']);
  const hostname = (v: string) => { try { return new URL(v.includes('://') ? v : `http://${v}`).hostname; } catch { return ''; } };
  app.addHook('onRequest', async (req, reply) => {
    const origin = req.headers.origin;
    const foreign = !LOCAL.has(hostname(req.headers.host ?? '')) || (!!origin && !LOCAL.has(hostname(origin)));
    if (foreign && req.headers.upgrade) { // WebSocket handshake: answer on the raw socket
      reply.hijack();
      req.raw.socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      return;
    }
    if (!LOCAL.has(hostname(req.headers.host ?? ''))) return fail(reply, 403, 'Open the app at http://127.0.0.1:4747');
    if (origin && !LOCAL.has(hostname(origin))) return fail(reply, 403, 'Requests from other websites are not allowed');
    if ((req.method === 'POST' || req.method === 'PUT') && !String(req.headers['content-type'] ?? '').startsWith('application/json')) {
      return fail(reply, 415, 'Send JSON');
    }
  });

  app.register(websocket);
  app.register(async scoped => {
    scoped.get('/ws', { websocket: true }, socket => {
      const off = bus.on(e => { if (socket.readyState === 1) socket.send(JSON.stringify(e)); });
      socket.on('close', off);
    });
  });

  app.get('/api/state', async () => {
    const settings = getSettings(repo);
    return {
      settings, hasApiKey: hasKey(), etsyConnected: !!readSecrets(dataDir).etsy?.tokens,
      etsy: (({ keystring, shopId, taxonomyId }) => ({ keystring, shopId, taxonomyId }))(readSecrets(dataDir).etsy ?? ({} as any)),
      drafts: repo.listDrafts('pending'), activity: repo.recentActivity(30), todayUsd: todaySpendUsd(repo),
      running: deps.isRunning(), agents,
      shopifyConnected: readShopifyCreds(dataDir) !== null, proposals: repo.listProposals('pending'),
    };
  });

  app.post('/api/run', async (_req, reply) => {
    if (!hasKey()) return fail(reply, 400, 'Add your Anthropic API key in Settings');
    if (deps.isRunning()) return fail(reply, 409, 'A run is already going');
    deps.run().catch(err => bus.emit({ type: 'log', text: `Run failed: ${(err as Error).message}` }));
    return reply.code(202).send({ ok: true });
  });

  app.post<{ Params: { id: string } }>('/api/drafts/:id/approve', async (req, reply) => {
    try {
      const etsy = getSettings(repo).mode === 'live' ? etsyFromSecrets(dataDir, fetchFn) : null;
      return await approve({ repo, bus, exportsDir: deps.exportsDir, publish: etsy ? etsy.publishListing : undefined }, Number(req.params.id));
    } catch (e) { return fail(reply, 400, (e as Error).message); }
  });

  app.post<{ Params: { id: string }; Body: { note?: string } }>('/api/drafts/:id/send-back', async (req, reply) => {
    try { return sendBack({ repo, bus }, Number(req.params.id), String(req.body?.note ?? '')); } catch (e) { return fail(reply, 400, (e as Error).message); }
  });

  app.get<{ Params: { id: string; n: string } }>('/api/drafts/:id/photo/:n', async (req, reply) => {
    const d = repo.getDraft(Number(req.params.id));
    const path = d && repo.getProduct(d.productId)?.imagePaths[Number(req.params.n) - 1];
    if (!path || !existsSync(path)) return fail(reply, 404, 'No such photo');
    return reply.type('image/png').send(createReadStream(path));
  });

  app.post<{ Body: { agent?: string; text?: string } }>('/api/chat', async (req, reply) => {
    const agent = req.body?.agent as AgentId;
    const text = String(req.body?.text ?? '').trim();
    if (!AGENT_IDS.includes(agent) || !text) return fail(reply, 400, 'Pick an agent and type a message');
    const store = (req.body as any)?.store === 'shopify' ? 'shopify' : 'etsy';
    return { reply: await chatWithAgent({ llm: deps.llm, repo, bus, shopify: deps.shopify }, agent, text.slice(0, 4000), store) };
  });

  app.put('/api/settings', async (req, reply) => {
    const p = SettingsPatch.safeParse(req.body);
    if (!p.success) return fail(reply, 400, p.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; '));
    if (p.data.mode === 'live' && !readSecrets(dataDir).etsy?.tokens) return fail(reply, 400, 'Connect your Etsy shop first');
    if (p.data.shopify) {
      const merged = { ...getSettings(repo).shopify, ...p.data.shopify };
      if (merged.floor > merged.multiplier) return fail(reply, 400, 'The lowest price multiplier must not be above the starting multiplier');
    }
    const next = setSettings(repo, { ...p.data, shopify: p.data.shopify ? { ...getSettings(repo).shopify, ...p.data.shopify } : undefined } as any);
    if (p.data.runTime) deps.onRunTimeChange?.(p.data.runTime);
    bus.emit({ type: 'cost', todayUsd: todaySpendUsd(repo), capUsd: next.capUsd });
    return next;
  });

  app.put<{ Body: { key?: string } }>('/api/secrets/anthropic', async (req, reply) => {
    const key = String(req.body?.key ?? '').trim();
    if (!key.startsWith('sk-')) return fail(reply, 400, 'That doesn’t look like an Anthropic API key (it should start with sk-)');
    writeApiKey(dataDir, key);
    return reply.code(204).send();
  });

  app.put<{ Body: { keystring?: string; sharedSecret?: string; shopId?: number; taxonomyId?: number } }>('/api/secrets/etsy', async (req, reply) => {
    const b = z.object({ keystring: z.string().min(5), sharedSecret: z.string().min(3), shopId: z.coerce.number().int().positive(), taxonomyId: z.coerce.number().int().positive().optional() }).safeParse(req.body);
    if (!b.success) return fail(reply, 400, 'Fill in the keystring, shared secret and shop number from your Etsy app page');
    const cur = readSecrets(dataDir).etsy;
    writeSecrets(dataDir, { etsy: { ...b.data, tokens: cur?.tokens } });
    return reply.code(204).send();
  });

  app.get('/api/etsy/connect', async (_req, reply) => {
    const e = readSecrets(dataDir).etsy;
    if (!e) return fail(reply, 400, 'Save your Etsy app details first');
    const a = authUrl({ keystring: e.keystring, redirectUri: ETSY_REDIRECT });
    writeSecrets(dataDir, { etsyPkce: { state: a.state, verifier: a.verifier } });
    return reply.redirect(a.url);
  });

  app.get<{ Querystring: { code?: string; state?: string; error?: string } }>('/api/etsy/callback', async (req, reply) => {
    const s = readSecrets(dataDir);
    if (req.query.error || !req.query.code || !s.etsy || req.query.state !== s.etsyPkce?.state) return reply.redirect('/?etsy=failed');
    try {
      const tokens = await exchangeCode({ keystring: s.etsy.keystring, redirectUri: ETSY_REDIRECT }, req.query.code, s.etsyPkce!.verifier, fetchFn);
      writeSecrets(dataDir, { etsy: { ...s.etsy, tokens }, etsyPkce: undefined });
      bus.emit({ type: 'log', text: 'Your Etsy shop is connected' });
      return reply.redirect('/?etsy=connected');
    } catch (e) {
      bus.emit({ type: 'log', text: (e as Error).message });
      return reply.redirect('/?etsy=failed');
    }
  });

  app.post<{ Body: { csv?: string } }>('/api/sales/import', async (req, reply) => {
    try { const added = importSoldOrdersCsv(repo, String(req.body?.csv ?? '')); bus.emit({ type: 'log', text: `Imported ${added} sale${added === 1 ? '' : 's'}` }); return { added }; }
    catch (e) { return fail(reply, 400, (e as Error).message); }
  });

  // ---- Shopify ----
  const needShopify = (reply: any) => { if (!deps.shopify) { fail(reply, 400, 'Shopify is not set up in this app'); return null; } return deps.shopify; };
  const startRun = (reply: any, opts: RunOpts) => {
    if (!hasKey()) return fail(reply, 400, 'Add your Anthropic API key in Settings');
    if (deps.isRunning()) return fail(reply, 409, 'A run is already going');
    deps.run(opts).catch(err => bus.emit({ type: 'log', text: `Run failed: ${(err as Error).message}` }));
    return reply.code(202).send({ ok: true });
  };

  app.put<{ Body: { token?: string; clientId?: string; clientSecret?: string } }>('/api/secrets/shopify', async (req, reply) => {
    const clientId = String(req.body?.clientId ?? '').trim(), clientSecret = String(req.body?.clientSecret ?? '').trim();
    const token = String(req.body?.token ?? '').trim();
    if (clientId || clientSecret) {
      if (clientId.length < 10 || clientSecret.length < 10) return fail(reply, 400, 'Paste both the Client ID and the Client secret from your app in the Dev Dashboard');
      writeShopifyClient(dataDir, clientId, clientSecret);
    } else {
      if (token.length < 10) return fail(reply, 400, 'Paste the Client ID and Client secret from your app in the Dev Dashboard');
      writeShopifyToken(dataDir, token);
    }
    const s = getSettings(repo).shopify;
    if (!s.connectedAt) setSettings(repo, { shopify: { ...s, connectedAt: new Date().toISOString() } });
    return reply.code(204).send();
  });
  app.post('/api/shopify/test', async (_req, reply) => {
    const shop = needShopify(reply); if (!shop) return;
    try { return { shopName: await shop.shopName() }; } catch (e) { return fail(reply, 400, (e as Error).message); }
  });
  app.get('/api/shopify/proposals', async () => repo.listProposals('pending'));
  const busy = (reply: any) => { if (deps.isRunning()) { fail(reply, 409, 'The agents are working right now. Try again when the run finishes.'); return true; } return false; };
  app.post<{ Params: { id: string } }>('/api/shopify/proposals/:id/approve', async (req, reply) => {
    const shop = needShopify(reply); if (!shop) return;
    if (busy(reply)) return;
    try { return await approveProposal({ repo, bus, shopify: shop }, Number(req.params.id)); } catch (e) { return fail(reply, 400, (e as Error).message); }
  });
  app.post<{ Params: { id: string }; Body: { note?: string } }>('/api/shopify/proposals/:id/send-back', async (req, reply) => {
    try { return sendBackProposal({ repo, bus }, Number(req.params.id), String(req.body?.note ?? '')); } catch (e) { return fail(reply, 400, (e as Error).message); }
  });
  app.post<{ Params: { id: string } }>('/api/shopify/proposals/:id/dismiss', async (req, reply) => {
    try { return dismissProposal({ repo, bus }, Number(req.params.id)); } catch (e) { return fail(reply, 400, (e as Error).message); }
  });
  app.get('/api/shopify/price-changes', async () => repo.listPriceChanges(50));
  app.post<{ Params: { id: string } }>('/api/shopify/price-changes/:id/undo', async (req, reply) => {
    const shop = needShopify(reply); if (!shop) return;
    if (busy(reply)) return;
    try { await undoPriceChange({ repo, bus, shopify: shop }, Number(req.params.id)); return { ok: true }; } catch (e) { return fail(reply, 400, (e as Error).message); }
  });
  app.get<{ Querystring: { week?: string } }>('/api/marketing', async req => {
    const all = repo.listContentItems();
    const week = req.query.week ?? all.at(-1)?.week ?? null;
    return { week, items: week ? all.filter(i => i.week === week) : [] };
  });
  app.post<{ Params: { id: string } }>('/api/marketing/:id/posted', async req => { repo.markPosted(Number(req.params.id)); return { ok: true }; });
  app.get('/api/reports', async () => ({ report: repo.latestWeekly('report'), ideas: repo.latestWeekly('ideas'), priceChanges: repo.listPriceChanges(30) }));
  app.post<{ Body: { existing?: boolean } }>('/api/shopify/check', async (req, reply) => startRun(reply, { steps: ['cleanup'], includeExisting: req.body?.existing === true }));
  app.post('/api/weekly/run', async (_req, reply) => startRun(reply, { steps: ['weekly'], forceWeekly: true }));

  if (deps.staticDir && existsSync(deps.staticDir)) {
    app.register(fastifyStatic, { root: deps.staticDir });
  }
  return app;
}

export const DEFAULT_PATHS = (root: string) => ({ dataDir: join(root, 'data'), exportsDir: join(root, 'exports'), productsDir: join(root, 'data', 'products'), staticDir: join(root, 'dist', 'web') });
