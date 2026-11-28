# Agent Control Room Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A local app where five AI agents research, make, list and analyze printable digital products for an Etsy shop, operated from a 3D "Cozy studio" control room with chat and an approval queue.

**Architecture:** A Node/TypeScript server owns everything stateful: SQLite memory, a typed event bus, the cost cap, the agent pipeline (code-orchestrated; each agent step is one Claude tool-use call), approvals, practice-mode export and the Etsy client. A Vite/Three.js front end renders the studio scene and panels, talking to the server over REST plus one WebSocket for live events. Product files are rendered deterministically from a structured `ProductSpec` with HTML templates and headless Chromium.

**Tech Stack:** Node 22, TypeScript 5, `@anthropic-ai/sdk` (Messages API, tool runner, structured outputs), `zod`, `fastify` + `@fastify/websocket` + `@fastify/static`, `better-sqlite3`, `playwright` (Chromium for PDF/PNG), `pdf-lib` (tests only), `node-cron`, `three`, `vite`, `vitest`.

**Spec:** `docs/design.md` (approved 2026-11-28). Visual reference: `mockups.html` (style A only, published at https://claude.ai/artifact/SoG5uLvBCuwGiq4RUvi6KQ).

## Global Constraints

- Nothing is published, priced on Etsy, or sent to anyone without an approval record created by the owner's click. Agents have **no** publish/price/delete/message tools at all.
- Modes: `practice` (default, no Etsy credentials needed) and `live`. One setting switches them.
- Daily cost cap default **$3.00**, adjustable; checked before **every** Claude call; "today" is the server's local date.
- Default model `claude-opus-5-5`, effort `medium`, both settable. Never append date suffixes to model IDs.
- Opus 5.5 rules: no `thinking: {type:"disabled"}`, no `budget_tokens`, no forced `tool_choice` (`any`/`tool`), no assistant prefill. Always check `stop_reason` (`refusal`, `max_tokens`) before reading content. Send `betas: ["server-side-fallback-2026-07-01"]` with `fallbacks: "default"`.
- Before writing any Claude call, read the claude-api skill files `typescript/claude-api/README.md`, `typescript/claude-api/tool-use.md` and `shared/tool-use-concepts.md`. Don't guess SDK names.
- Products: printable PDFs only, kinds `weekly_planner | habit_tracker | checklist | budget_tracker | meal_planner`; each exported in **A4 and US Letter**; **5** mockup photos per product at **2000×2000** PNG.
- Etsy listing limits: title ≤ 140 chars, exactly **13** tags, each ≤ 20 chars, price in cents ≥ 100.
- Every description ends with exactly: `Designed with the help of AI tools and reviewed by the shop owner before listing.`
- Server listens on `127.0.0.1:4747` only. The API key lives in `data/secrets.json` (file mode 600) and is never sent to the browser.
- Daily scheduled run at `09:00` local, plus manual runs. Only one run at a time.
- Data dir `data/` (db `data/app.db`), exports `exports/`. Both are gitignored.
- User-facing copy is plain English, no jargon; example data is gone from the real UI.

## Review Focus

1. **No API key, or a rejected key:** pressing Start shows "Add your Anthropic API key in Settings" (or "Your API key was rejected") and nothing crashes. Tests in Tasks 4 and 11.
2. **Cap reached mid-run:** the run stops cleanly, finished drafts are kept, and the HUD says "Stopped: daily spending limit reached". Test in Task 7.
3. **Refusal or malformed model output for one idea:** that idea is skipped with an activity line, and the run continues with the next idea. Test in Task 7.
4. **Duplicate idea** (same or near-same title as an existing product): Scout drops it before Maker spends money. Test in Task 6.
5. **Overlapping runs or a restart mid-run:** a second Start while running answers "A run is already going"; on boot, any run left `running` is marked `failed` with reason `server restarted`. Test in Task 7.

---

## File Structure

```
package.json  tsconfig.json  vite.config.ts  vitest.config.ts  .gitignore  README.md
server/
  index.ts              boot: db, bus, recovery, http, scheduler
  types.ts              shared types (AgentId, BusEvent, rows) — imported by web too
  db.ts                 open + migrate SQLite
  repo.ts               typed queries; the only module that writes SQL
  settings.ts           getSettings/setSettings, secrets file
  events.ts             EventBus (+ persists `log` events to activity)
  llm/cost.ts           price table, usageToUsd
  llm/budget.ts         todaySpend, assertUnderCap, CapReachedError
  llm/client.ts         Llm interface + AnthropicLlm implementation
  agents/prompts.ts     system prompts per role
  agents/scout.ts  agents/maker.ts  agents/lister.ts  agents/analyst.ts
  products/spec.ts      ProductSpec zod schema
  products/templates/   one HTML template per kind + mockups.html
  products/render.ts    renderProduct(spec) -> files
  pipeline.ts           runPipeline, run lock, boot recovery
  approvals.ts          approve / sendBack; the only path to publish/export
  export.ts             practice-mode export folder
  etsy/client.ts  etsy/oauth.ts  etsy/sales.ts
  chat.ts               chatWithAgent
  routes.ts             REST + WebSocket
  scheduler.ts
web/
  index.html  main.ts  api.ts  state.ts
  scene/studio.ts  scene/bots.ts
  ui/panels.ts  ui/chat.ts  ui/settings.ts  styles.css
tests/                  mirrors server/ (+ tests/web/state.test.ts)
```

---

### Task 1: Scaffold, database, repository, settings

**Files:**
- Create: `package.json`, `tsconfig.json`, `vitest.config.ts`, `.gitignore`, `server/types.ts`, `server/db.ts`, `server/repo.ts`, `server/settings.ts`
- Test: `tests/repo.test.ts`, `tests/settings.test.ts`

**Interfaces:**
- Produces (`server/types.ts`):
  ```ts
  export type AgentId = 'scout'|'maker'|'lister'|'analyst'|'hub';
  export type AgentStatus = 'idle'|'working'|'waiting';
  export type Mode = 'practice'|'live';
  export type DraftStatus = 'pending'|'approved'|'sent_back'|'exported'|'published'|'failed';
  export interface Settings { mode: Mode; capUsd: number; model: string; effort: 'low'|'medium'|'high'; runTime: string /* "HH:MM" */; }
  export interface Idea { id: number; runId: number; title: string; niche: string; keywords: string[]; priceLowCents: number; priceHighCents: number; rationale: string; }
  export interface Product { id: number; ideaId: number; spec: unknown; pdfPaths: string[]; imagePaths: string[]; }
  export interface Draft { id: number; productId: number; title: string; tags: string[]; description: string; priceCents: number; status: DraftStatus; note: string|null; etsyListingId: number|null; }
  ```
- Produces: `openDb(path: string): Database` (runs migrations idempotently); `class Repo` with `insertIdea, insertProduct, insertDraft, getDraft, listDrafts(status?), updateDraft(id, patch), startRun(): number, finishRun(id, status: 'finished'|'stopped'|'failed', reason?: string), runningRun(): {id:number}|null, addCost(row), costsSince(isoDate): number, addChat(agent, role:'user'|'agent', text), recentChats(agent, limit), addInstruction(agent: AgentId|null, text), activeInstructions(agent): string[], upsertSale(row), salesSince(isoDate), addActivity(text), recentActivity(limit), allProductTitles(): string[]`.
- Produces: `getSettings(repo): Settings`, `setSettings(repo, patch: Partial<Settings>): Settings`, `readApiKey(dataDir): string|null`, `writeApiKey(dataDir, key): void`.

Tables: `settings(key PK, value)`, `runs`, `ideas`, `products`, `drafts`, `costs(at, agent, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, usd)`, `chats`, `instructions(active INTEGER)`, `sales(receipt_id, listing_id, title, amount_cents, sold_at, UNIQUE(receipt_id, listing_id))`, `activity`. JSON columns are stored as TEXT.

- [ ] **Step 1:** `git init`, `npm init`, install deps, and add the `test` script (`vitest run`) and `typecheck` (`tsc --noEmit`). `.gitignore`: `node_modules data exports dist .env`.
- [ ] **Step 2: Write failing tests**
  ```ts
  test('migrations are idempotent', () => { const db = openDb(':memory:'); expect(() => openDb_migrate(db)).not.toThrow(); });
  test('draft round-trips with tags array', () => { /* insertIdea → insertProduct → insertDraft({tags:['a','b'],...}) */ expect(repo.getDraft(id)!.tags).toEqual(['a','b']); expect(repo.getDraft(id)!.status).toBe('pending'); });
  test('runningRun returns the open run', () => { const id = repo.startRun(); expect(repo.runningRun()?.id).toBe(id); repo.finishRun(id,'finished'); expect(repo.runningRun()).toBeNull(); });
  test('settings defaults', () => expect(getSettings(repo)).toEqual({ mode:'practice', capUsd:3, model:'claude-opus-5-5', effort:'medium', runTime:'09:00' }));
  test('api key file is mode 600 and round-trips', () => { writeApiKey(dir,'sk-x'); expect(statSync(join(dir,'secrets.json')).mode & 0o777).toBe(0o600); expect(readApiKey(dir)).toBe('sk-x'); });
  ```
  (Expose the migration as part of `openDb`; the idempotence test calls it twice on one db.)
- [ ] **Step 3:** Run `npx vitest run tests/repo.test.ts tests/settings.test.ts`. Expected: FAIL (modules missing).
- [ ] **Step 4:** Implement `db.ts`, `repo.ts`, `settings.ts`, `types.ts`.
- [ ] **Step 5:** Run the tests and `npm run typecheck`. Expected: PASS.
- [ ] **Step 6:** Commit `feat: scaffold, sqlite memory and settings`.

---

### Task 2: Event bus

**Files:** Create `server/events.ts` · Test `tests/events.test.ts`

**Interfaces:**
- Consumes: `Repo.addActivity`.
- Produces (add to `server/types.ts`):
  ```ts
  export type BusEvent =
    | { type:'agent_status'; agent:AgentId; status:AgentStatus; task:string }
    | { type:'handoff'; from:AgentId; to:AgentId; summary:string }
    | { type:'draft_ready'; draftId:number }
    | { type:'draft_resolved'; draftId:number; decision:'approved'|'sent_back' }
    | { type:'chat'; agent:AgentId; role:'user'|'agent'; text:string }
    | { type:'cost'; todayUsd:number; capUsd:number }
    | { type:'log'; text:string }
    | { type:'run'; state:'started'|'finished'|'stopped'|'failed'; reason?:string };
  ```
- Produces: `class EventBus { constructor(repo: Repo); emit(e: BusEvent): void; on(fn: (e: BusEvent) => void): () => void }`. `log` events are also written with `repo.addActivity`.

- [ ] **Step 1: Failing tests:** `emit` delivers to every subscriber in order; the unsubscribe function stops delivery; a `log` event appears in `repo.recentActivity(1)[0].text`; a subscriber that throws doesn't stop the others.
- [ ] **Step 2:** Run. Expected FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run. Expected PASS.
- [ ] **Step 5:** Commit `feat: typed event bus`.

---

### Task 3: Cost accounting and the daily cap

**Files:** Create `server/llm/cost.ts`, `server/llm/budget.ts` · Test `tests/llm/cost.test.ts`, `tests/llm/budget.test.ts`

**Interfaces:**
- Produces: `PRICES: Record<string,{in:number; out:number; cacheRead:number}>` per million tokens: `claude-opus-5-5 {4, 20, 0.20}`, `claude-sonnet-5-5 {2, 10, 0.10}`, `claude-haiku-5-5 {0.10, 0.50, 0.01}`. Cache writes are priced at 1.25 × `in`. An unknown model throws `Error('No price for model X')`.
- Produces: `usageToUsd(model: string, u: {input_tokens:number; output_tokens:number; cache_read_input_tokens?:number|null; cache_creation_input_tokens?:number|null}): number`.
- Produces: `class CapReachedError extends Error`; `todaySpendUsd(repo, now = new Date()): number` (sums `costs` since local midnight); `assertUnderCap(repo, settings, now?): void` throws `CapReachedError` when spend ≥ `capUsd`.

- [ ] **Step 1: Failing tests:**
  ```ts
  expect(usageToUsd('claude-opus-5-5',{input_tokens:1_000_000,output_tokens:0})).toBeCloseTo(4);
  expect(usageToUsd('claude-opus-5-5',{input_tokens:0,output_tokens:100_000})).toBeCloseTo(2);
  expect(usageToUsd('claude-opus-5-5',{input_tokens:0,output_tokens:0,cache_read_input_tokens:1_000_000})).toBeCloseTo(0.2);
  expect(() => usageToUsd('nope',{input_tokens:1,output_tokens:1})).toThrow('No price');
  // budget: a cost at 23:59 yesterday doesn't count; $3.00 spent with cap 3 → throws CapReachedError; $2.99 → ok
  ```
- [ ] **Step 2:** Run. FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run. PASS.
- [ ] **Step 5:** Commit `feat: cost accounting and daily cap`.

---

### Task 4: Claude client wrapper

**Files:** Create `server/llm/client.ts` · Test `tests/llm/client.test.ts`

**Interfaces:**
- Consumes: `assertUnderCap`, `usageToUsd`, `Repo.addCost`, `EventBus` (`cost` event), `getSettings`, `readApiKey`.
- Produces:
  ```ts
  export class MissingKeyError extends Error {}   // message: 'Add your Anthropic API key in Settings'
  export class BadKeyError extends Error {}       // message: 'Your API key was rejected'
  export class RefusalError extends Error {}
  export class OutputError extends Error {}       // max_tokens hit, or output failed schema
  export interface RunOpts<T> { agent: AgentId; system: string; messages: Anthropic.MessageParam[]; tools?: unknown[] /* betaZodTool[] or server tools */; schema?: z.ZodType<T>; maxTokens?: number; }
  export interface Llm { run<T = string>(o: RunOpts<T>): Promise<{ text: string; parsed: T | undefined }>; }
  export function createLlm(deps: { repo: Repo; bus: EventBus; dataDir: string; client?: Anthropic }): Llm;
  ```
- Behavior: check the cap **before** every request, including each tool-runner turn (use the runner's per-turn hook). Build the client lazily from `readApiKey` (or throw `MissingKeyError`); `AuthenticationError` maps to `BadKeyError`. The model and effort come from settings (`output_config.effort`) and the request carries `fallbacks: "default"` with the server-side-fallback beta. When `tools` are given, use `client.beta.messages.toolRunner`; for `schema`, use structured outputs (`output_config.format` via the SDK's zod helper). Record a `costs` row per response from `usage` (use the model the response reports), then emit `cost`. `stop_reason === 'refusal'` throws `RefusalError`; `max_tokens` or a schema failure throws `OutputError`. Stream with `max_tokens` 32000 by default and use `.finalMessage()`.

- [ ] **Step 1: Failing tests** (inject a fake `client` whose methods return canned messages):
  - with no key and no injected client → rejects `MissingKeyError` with the exact message;
  - one successful call writes one `costs` row with the right USD and emits a `cost` event;
  - spend at the cap → rejects `CapReachedError` and the fake client was **not** called;
  - `stop_reason: 'refusal'` → `RefusalError`;
  - with a `schema`, invalid JSON → `OutputError`;
  - the request body includes `fallbacks: 'default'`, `output_config.effort: 'medium'`, model `claude-opus-5-5`, and no `thinking` field.
- [ ] **Step 2:** Run. FAIL.
- [ ] **Step 3:** Implement (read the skill files named in Global Constraints first).
- [ ] **Step 4:** Run. PASS. `npm run typecheck` passes.
- [ ] **Step 5:** Commit `feat: claude client wrapper with cap, cost and refusal handling`.

---

### Task 5: Product spec and rendering

**Files:** Create `server/products/spec.ts`, `server/products/templates/{weekly_planner,habit_tracker,checklist,budget_tracker,meal_planner,mockups}.html`, `server/products/render.ts` · Test `tests/products/render.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export const ProductSpec = z.object({
    kind: z.enum(['weekly_planner','habit_tracker','checklist','budget_tracker','meal_planner']),
    title: z.string().min(3).max(60), subtitle: z.string().max(80),
    palette: z.object({ paper: hex, ink: hex, primary: hex, accent: hex }),
    font: z.enum(['Inter','Lora','Nunito','Playfair Display','Work Sans']),
    pageCount: z.number().int().min(1).max(30),
    labels: z.array(z.string().max(40)).max(20),   // section/row labels the template fills in
  });
  export type ProductSpec = z.infer<typeof ProductSpec>;
  export async function renderProduct(spec: ProductSpec, outDir: string): Promise<{ pdfPaths: string[]; imagePaths: string[] }>;
  ```
  Output: `outDir/<slug>-A4.pdf`, `outDir/<slug>-Letter.pdf`, `outDir/photo-1..5.png`. Fonts are bundled locally (`@fontsource/*`) so rendering works offline. Mockups: (1) cover, (2) inside page, (3) page on a desk scene, (4) "what's included" grid, (5) sizes and page count.

- [ ] **Step 1: Failing tests:** for a sample `weekly_planner` spec with `pageCount: 4`, both PDFs exist and `pdf-lib` reports 4 pages, sized 595×842 pt (A4) and 612×792 pt (Letter) within ±1; there are 5 PNGs, each 2000×2000 (read the IHDR bytes). `ProductSpec.parse` rejects `pageCount: 0` and a non-hex color. Every kind renders without throwing (`test.each`).
- [ ] **Step 2:** Run. FAIL.
- [ ] **Step 3:** Implement templates (CSS `@page` sizes; repeat page blocks `pageCount` times) and `render.ts` with one shared Playwright browser per call.
- [ ] **Step 4:** Run. PASS.
- [ ] **Step 5:** Commit `feat: deterministic PDF and mockup rendering`.

---

### Task 6: The four role agents

**Files:** Create `server/agents/prompts.ts`, `scout.ts`, `maker.ts`, `lister.ts`, `analyst.ts` · Test `tests/agents/*.test.ts`

**Interfaces:**
- Consumes: `Llm.run`, `Repo` reads, `ProductSpec`, `renderProduct`.
- Produces:
  ```ts
  export async function analyze(llm: Llm, repo: Repo): Promise<string /* notes for Scout */>;
  export async function scout(llm: Llm, repo: Repo, notes: string, max = 3): Promise<Omit<Idea,'id'|'runId'>[]>;
  export function isDuplicate(title: string, existing: string[]): boolean;
  export async function make(llm: Llm, idea: Idea, outDir: string, revisionNote?: string): Promise<{ spec: ProductSpec; pdfPaths: string[]; imagePaths: string[] }>;
  export async function list(llm: Llm, idea: Idea, spec: ProductSpec, revisionNote?: string): Promise<{ title: string; tags: string[]; description: string; priceCents: number }>;
  export const DISCLOSURE = 'Designed with the help of AI tools and reviewed by the shop owner before listing.';
  ```
- Each system prompt includes the role, the owner's `activeInstructions(agent)` and the global rules (no trademarks or brand names, original designs only).
- Scout gets the `web_search_20260209` server tool (`max_uses: 5`) and returns ideas through a schema.
- Analyst reads `salesSince(28 days ago)` and the drafts; with no sales it says so plainly.
- `isDuplicate` lowercases, strips punctuation and stopwords, and reports a duplicate at Jaccard word overlap ≥ 0.6.
- `list` validates its output and, on violation, retries once with the errors listed. Then it enforces the rules in code: drop tags over 20 chars, dedupe tags, and if fewer than 13 remain after the retry, throw `OutputError`; the description is trimmed and `DISCLOSURE` appended if it's missing. The price is clamped to [100, 5000] cents.

- [ ] **Step 1: Failing tests** (fake `Llm` returning canned `parsed`):
  - `isDuplicate('Undated ADHD Weekly Planner', ['ADHD weekly planner undated'])` → true; `isDuplicate('Meal Planner', ['Budget Tracker'])` → false;
  - `scout` drops an idea that duplicates `repo.allProductTitles()`;
  - `list` output always ends with `DISCLOSURE`, has exactly 13 tags all ≤ 20 chars, and a title ≤ 140 chars;
  - `list` with 14 tags (one 25 chars long) → 13 valid tags, no retry needed;
  - `list` with 10 valid tags twice → `OutputError`;
  - `make` passes `revisionNote` into the user message when given, and returns files from `renderProduct` (mocked);
  - prompts include an active instruction text.
- [ ] **Step 2:** Run. FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run. PASS.
- [ ] **Step 5:** Commit `feat: scout, maker, lister and analyst agents`.

---

### Task 7: Pipeline, run lock, recovery

**Files:** Create `server/pipeline.ts` · Test `tests/pipeline.test.ts`

**Interfaces:**
- Consumes: Task 6 functions, `Repo`, `EventBus`, `CapReachedError`, `RefusalError`, `OutputError`, `MissingKeyError`, `BadKeyError`.
- Produces:
  ```ts
  export class RunInProgressError extends Error {}  // 'A run is already going'
  export async function runPipeline(deps: { llm: Llm; repo: Repo; bus: EventBus; exportsDir: string }): Promise<{ runId: number; drafts: number[] }>;
  export function recoverStaleRuns(repo: Repo): number;  // marks running → failed 'server restarted'
  ```
- Order of work:
  1. Revise every `sent_back` draft first: Maker if the note mentions the design, Lister otherwise. Decide by asking the hub agent via a small schema call `{target:'maker'|'lister'}`. Each revision creates a new draft and marks the old one `failed`.
  2. Analyst produces notes for Scout.
  3. Scout returns ideas.
  4. For each idea: Maker, then Lister, then `insertDraft` and `draft_ready`.
- Emit `agent_status` (working before a step, idle after), `handoff` between steps, `log` lines in plain English, and `run` started/finished/stopped/failed.
- A per-idea `RefusalError`/`OutputError` logs "Skipped "<title>": <short reason>" and continues.
- `CapReachedError` stops with `run stopped`, reason `Stopped: daily spending limit reached`.
- `MissingKeyError`/`BadKeyError` fail the run with that message.
- The hub status is `waiting` whenever pending drafts exist.

- [ ] **Step 1: Failing tests** (fake agents via `vi.mock`):
  - a happy run with 2 ideas → 2 pending drafts; events include `run started`, handoffs scout→maker→lister→hub, `draft_ready` ×2, and `run finished`, in that order;
  - a second concurrent `runPipeline` → `RunInProgressError`;
  - the cap is hit during idea 2 → idea 1's draft exists, and the last event is `run stopped` with the exact reason;
  - a refusal on idea 1 → a "Skipped" log line, and idea 2 still produces a draft;
  - a `sent_back` draft is revised before Scout runs;
  - `recoverStaleRuns` marks an open run `failed` with reason `server restarted` and returns 1.
- [ ] **Step 2:** Run. FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run. PASS.
- [ ] **Step 5:** Commit `feat: pipeline with run lock, cap stop and recovery`.

---

### Task 8: Approvals and practice-mode export

**Files:** Create `server/approvals.ts`, `server/export.ts` · Test `tests/approvals.test.ts`

**Interfaces:**
- Consumes: `Repo`, `EventBus`, `getSettings`, and (live mode) `publishListing` from Task 9, injected so this task tests without Etsy.
- Produces:
  ```ts
  export async function approve(deps: { repo; bus; exportsDir: string; publish?: (d: Draft, p: Product) => Promise<number> }, draftId: number): Promise<Draft>;
  export function sendBack(deps: { repo; bus }, draftId: number, note: string): Draft;
  export function exportDraft(d: Draft, p: Product, exportsDir: string): string; // returns folder path
  ```
- Only a `pending` draft can be approved or sent back (otherwise throw `Error('This draft was already handled')`). An empty note is rejected with `Error('Tell the agents what to change')`.
- Practice mode: approval exports `exports/YYYY-MM-DD-<slug>/` with `files/` (both PDFs), `photos/` (5 PNGs) and `listing.txt` (Title, Price as `$6.50`, Tags comma-separated, Description), then sets status `exported`.
- Live mode: call `publish`, store `etsyListingId`, set status `published`; on error set status `failed` and log the Etsy message.
- Emit `draft_resolved` and a `log` either way.

- [ ] **Step 1: Failing tests:**
  - practice approve → the folder has 2 PDFs, 5 photos, and a `listing.txt` containing `Price: $6.50` and the disclosure line; status `exported`;
  - approving twice → throws `already handled`;
  - `sendBack` with `''` → throws; with a note → status `sent_back`, note stored, event emitted;
  - live approve with a fake `publish` resolving `123` → `etsyListingId` 123, status `published`;
  - a rejecting `publish` → status `failed` and a log line with the message.
- [ ] **Step 2:** Run. FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run. PASS.
- [ ] **Step 5:** Commit `feat: approvals and practice-mode export`.

---

### Task 9: Etsy connection, publishing and sales

**Files:** Create `server/etsy/oauth.ts`, `server/etsy/client.ts`, `server/etsy/sales.ts` · Test `tests/etsy/*.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export function authUrl(cfg: { keystring: string; redirectUri: string }): { url: string; state: string; verifier: string }; // PKCE S256, scopes 'listings_r listings_w shops_r transactions_r'
  export async function exchangeCode(cfg, code: string, verifier: string, fetchFn = fetch): Promise<EtsyTokens>;
  export async function refreshIfNeeded(tokens: EtsyTokens, cfg, fetchFn = fetch): Promise<EtsyTokens>;
  export function createEtsy(cfg: { keystring: string; sharedSecret: string; shopId: number; tokens: () => Promise<EtsyTokens> }, fetchFn = fetch): {
    publishListing(d: Draft, p: Product): Promise<number>;   // create draft listing → upload files → upload images → activate
    syncReceipts(repo: Repo, sinceIso: string): Promise<number>;
  };
  export function importSoldOrdersCsv(repo: Repo, csv: string): number; // Etsy "Sold Order Items" export
  ```
- Etsy credentials (keystring, shared secret, tokens, shop id) live in `data/secrets.json` beside the API key and are never returned to the browser.
- Before coding, verify the endpoint paths, required listing fields (`who_made`, `when_made`, `taxonomy_id`, `type: 'download'`) and the `x-api-key` format against Etsy's current Open API v3 docs. Note any deviation in a code comment.
- `importSoldOrdersCsv` maps the columns `Sale Date, Item Name, Listing ID, Order ID, Item Total` and upserts sales (no duplicates on re-import).

- [ ] **Step 1: Failing tests** (fake `fetch` recording calls):
  - `authUrl` has `code_challenge_method=S256` and all four scopes;
  - `publishListing` calls create → files ×2 → images ×5 → activate in that order and returns the listing id;
  - a 401 on create → throws `Error` whose message includes Etsy's error text;
  - `syncReceipts` upserts the receipts' transactions, and a re-sync adds 0;
  - `importSoldOrdersCsv` on a 3-row fixture returns 3, and returns 0 when imported again.
- [ ] **Step 2:** Run. FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run. PASS.
- [ ] **Step 5:** Commit `feat: etsy oauth, publishing and sales sync`.

---

### Task 10: Chat with an agent

**Files:** Create `server/chat.ts` · Test `tests/chat.test.ts`

**Interfaces:**
- Consumes: `Llm.run` (with tools), `Repo`, `EventBus`, prompts from Task 6.
- Produces: `export async function chatWithAgent(deps: { llm; repo; bus }, agent: AgentId, text: string): Promise<string>`.
- Context: the role prompt, the last 20 chat messages for that agent, active instructions, and today's pending drafts summary.
- Tools (via `betaZodTool`):
  - `save_instruction({ text, appliesTo: AgentId | 'all' })` → `addInstruction`; the agent tells the owner it saved it;
  - `shop_summary()` → listings exported/published, sales last 7/28 days, pending drafts;
  - `recent_drafts({ limit })`.
- No tool starts runs, publishes, or spends beyond the reply itself.
- Store and emit both the user message and the reply as `chat` events.
- Errors: `CapReachedError` → reply "I've hit today's spending limit. Raise it in Settings or talk to me tomorrow."; `MissingKeyError` → its message. Neither throws to the caller.

- [ ] **Step 1: Failing tests:**
  - a reply is stored and 2 `chat` events are emitted (user, agent);
  - a fake LLM that calls `save_instruction` → `activeInstructions('scout')` contains the text;
  - cap reached → returns the exact limit message and the LLM is not called;
  - the history passed to the LLM is capped at 20 messages.
- [ ] **Step 2:** Run. FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run. PASS.
- [ ] **Step 5:** Commit `feat: chat with individual agents`.

---

### Task 11: HTTP + WebSocket server, scheduler, boot

**Files:** Create `server/routes.ts`, `server/scheduler.ts`, `server/index.ts` · Test `tests/routes.test.ts`, `tests/scheduler.test.ts`

**Interfaces:**
- Produces: `buildServer(deps): FastifyInstance` with:
  - `GET /api/state` → `{ settings, hasApiKey: boolean, etsyConnected: boolean, drafts: Draft[] (pending), activity, todayUsd, running: boolean, agents: Record<AgentId,{status,task}> }`
  - `POST /api/run` → 202 `{ ok: true }`, or 409 `{ error: 'A run is already going' }`, or 400 `{ error: 'Add your Anthropic API key in Settings' }` when there's no key
  - `POST /api/drafts/:id/approve`, `POST /api/drafts/:id/send-back { note }`
  - `POST /api/chat { agent, text }` → `{ reply }`
  - `PUT /api/settings` (partial `Settings`, validated: capUsd 0.5–50, runTime `HH:MM`, model must be in `PRICES`)
  - `PUT /api/secrets/anthropic { key }` → 204, never echoes the key
  - `GET /api/etsy/connect` → redirect; `GET /api/etsy/callback`; `PUT /api/secrets/etsy { keystring, sharedSecret, shopId }`
  - `POST /api/sales/import { csv }`
  - `GET /ws` → pushes every `BusEvent` as JSON
  - static files from `dist/web` in production
- Produces: `startScheduler(deps): { reschedule(runTime: string): void; stop(): void }` using `node-cron` at the settings time, local timezone; it calls `runPipeline`, and `RunInProgressError` is logged, not thrown. In live mode it also runs `syncReceipts` daily before the pipeline.
- `index.ts`: open the db, call `recoverStaleRuns`, wire the bus, start the scheduler, `listen({ host: '127.0.0.1', port: 4747 })`.

- [ ] **Step 1: Failing tests** (`fastify.inject`, fake deps):
  - `POST /api/run` with no key → 400 with the exact message;
  - while running → 409;
  - `PUT /api/secrets/anthropic` then `GET /api/state` → `hasApiKey: true`, and the response body doesn't contain the key string anywhere;
  - `PUT /api/settings {capUsd: 100}` → 400;
  - approve and send-back routes call through (status changes);
  - a bus event is received by a connected WebSocket client;
  - the scheduler computes cron `0 9 * * *` from `'09:00'` and reschedules on change.
- [ ] **Step 2:** Run. FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run. PASS. Then `npx tsx server/index.ts` starts, and `curl -s 127.0.0.1:4747/api/state` returns JSON.
- [ ] **Step 5:** Commit `feat: http, websocket, scheduler and boot`.

---

### Task 12: Control room front end

**Files:** Create `vite.config.ts`, `web/index.html`, `web/main.ts`, `web/api.ts`, `web/state.ts`, `web/scene/studio.ts`, `web/scene/bots.ts`, `web/ui/panels.ts`, `web/ui/chat.ts`, `web/ui/settings.ts`, `web/styles.css`, `README.md` · Test `tests/web/state.test.ts`

**Interfaces:**
- Consumes: the Task 11 routes and `BusEvent` from `server/types.ts`.
- Produces: `reduce(state: UiState, e: BusEvent): UiState` in `web/state.ts`, where `UiState = { agents: Record<AgentId,{status:AgentStatus; task:string}>; drafts: Draft[]; activity: string[]; chats: Record<AgentId,{role:'user'|'agent'; text:string}[]>; todayUsd: number; capUsd: number; running: boolean; banner: string|null }`.

Port **style A (Cozy studio) only** from `mockups.html`: the scene, the upgraded bots with props, billboarded screens drawn on top, packets along the route, speech bubbles, the chat panel, the approval queue, the activity log and the HUD. Remove the style tabs, all example data, scripted packets and pretend replies. Packets now spawn on `handoff` events, screens show `agent_status.task`, and the bubble appears on agent `chat` events.

HUD: waiting on you (pending drafts), spent today `$x.xx of $3.00`, mode chip (`Practice mode` / `Live on Etsy`), and a banner for run stopped/failed reasons.

Settings drawer:
- Anthropic key field (write-only; shows "Saved" when `hasApiKey`);
- mode switch (Live is disabled until Etsy is connected);
- daily limit;
- model and effort;
- run time;
- Etsy connect steps;
- CSV import.

Approval cards show photo 1, title, price, tags, the full description on expand, and a "Send back" button that requires a note.

Vite dev proxies `/api` and `/ws` to 4747. `npm run dev` runs both; `npm run build && npm start` serves the built app.

- [ ] **Step 1: Failing tests** for `reduce`:
  - `agent_status` updates that agent;
  - `draft_ready` → refetch flag set (or the draft is appended when included);
  - `draft_resolved` removes the draft;
  - agent `chat` appends to that agent's thread;
  - `run stopped` sets `banner` to the reason and `running: false`;
  - `cost` updates `todayUsd`;
  - activity keeps at most 30 lines, newest first.
- [ ] **Step 2:** Run. FAIL.
- [ ] **Step 3:** Implement `state.ts`, then the scene and UI modules.
- [ ] **Step 4:** Run the tests: PASS. `npm run build` succeeds. Start the app with a fake LLM (`FAKE_LLM=1`, a canned `Llm` used only when that env var is set) and take one Playwright screenshot of the studio after a run. Check that the robots, screens, the approval card and the chat reply are visible.
- [ ] **Step 5:** Write `README.md`: install, add the key in Settings, press Start, find practice exports, Etsy connection steps (developer app request, callback URL `http://127.0.0.1:4747/api/etsy/callback`), and how to change the limit.
- [ ] **Step 6:** Commit `feat: 3D control room front end`.
