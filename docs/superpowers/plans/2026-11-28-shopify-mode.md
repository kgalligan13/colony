# Shopify Mode + Marketing & Support Agents Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the existing agent team run the PawsEase Shopify store (product cleanup, autonomous pricing, weekly report and ideas) and add Marketer and Support agents, all in the same control room.

**Architecture:** A new `server/shopify/` module owns every Admin API call. Non-price writes go only through `server/shopify/approvals.ts`; price writes go only through `server/shopify/pricing.ts`, which enforces the guardrails. New Shopify-side agents live in `server/agents/shopify/`. The pipeline runs Shopify cleanup → Monday weekly jobs → Etsy, under the shared cap. The UI gains two desks, side-panel tabs and a store switch in chat.

**Tech Stack:** Unchanged: Node 22.13+, TypeScript, `node:sqlite`, Fastify, Three.js, Vite, Vitest, `@anthropic-ai/sdk` via `server/llm/client.ts`. Shopify GraphQL Admin API over `fetch`.

**Spec:** `docs/superpowers/specs/2026-11-28-shopify-mode-design.md` (builds on `docs/design.md`).

## Global Constraints

- No native dependencies (install must work on Windows without a compiler).
- Shopify Admin API version pinned once: `SHOPIFY_API_VERSION = '2026-10'` in `server/shopify/client.ts`. Use current (non-deprecated) fields; the store rejects deprecated ones (e.g. `collectionUpdate(input:)`).
- Scopes listed in Settings help: `read_products, write_products, read_orders, read_inventory, read_online_store_pages, read_legal_policies, read_shipping`.
- Shopify token lives in `data/secrets.json` as `shopifyToken`; never returned by any route.
- Shopify always writes to the live store (the Etsy practice/live `mode` does not apply).
- Only `pricing.ts` changes prices; only `shopify/approvals.ts` makes other Shopify writes. Agent tools never write to Shopify.
- Pricing: cost = variant `inventoryItem.unitCost` (includes CJ shipping); start = 2.3× cost rounded **up** to `.99`; floor 1.8× cost; max ±25% per product per rolling 7 days; ceiling $120 (floor price above ceiling → propose draft); missing cost → no change, logged.
- Default daily cap $5.00 (`DEFAULT_SETTINGS.capUsd = 5`).
- Marker tag `pawsease-cleaned`; collection tags allowlist default `["senior-comfort","calm-cozy","dog-bed","dog-steps","dog-enrichment"]`.
- First run: only products created after `shopifyConnectedAt` are proposed.
- Run order: Shopify cleanup → (Mondays, local time) report → repricing → Scout ideas → Marketer pack → Etsy pipeline. Each weekly piece is saved when done and skipped if already saved for that ISO week.
- Copy rules (Shopify + marketing): no health/medical claims, no invented reviews/testimonials/stories presented as real, no fake scarcity or discounts. Enforced by `assertCleanCopy(text)` (Task 4) on all generated Shopify/marketing copy.
- Etsy rules (printables only, AI disclosure) apply to Etsy prompts only.
- New agent IDs: `marketer`, `support`. Stores: `'etsy' | 'shopify'`.
- Every new user-visible string is plain English.

## Review Focus

1. **Missing or revoked Shopify token:** Shopify steps log "Connect Shopify in Settings" (or "Shopify rejected the access token") and the Etsy pipeline still runs. Test in Task 8.
2. **Product deleted or changed in Shopify between proposal and approval:** approval fails with a clear message, the card stays pending with the error, and nothing is half-applied. Test in Task 5.
3. **Weekly job cut off by the cap:** the next run resumes the missing pieces without redoing finished ones. Test in Task 8.
4. **Marketer returns an image URL that isn't one of the store's photos:** that item is dropped with a log line; the pack still saves. Test in Task 7.
5. **Repricing on a product whose cost is missing, or a change past 25%:** no change, or a change clamped to 25%, never below the floor. Test in Task 3.

---

## File Structure

```
server/
  types.ts                 + StoreId, new AgentIds, Shopify row types
  db.ts                    + tables: shopify_proposals, price_changes, content_items, weekly_outputs; store column on chats/instructions
  repo.ts                  + methods for the above
  settings.ts              + ShopifySettings defaults; capUsd 5; shopifyToken secret
  shopify/client.ts        Admin API calls (fetch-injectable)
  shopify/pricing.ts       guardrailed pricing + undo
  shopify/approvals.ts     approve / send back cleanup + draft proposals
  shopify/copy.ts          assertCleanCopy
  agents/prompts.ts        per-store prompts + marketer/support roles
  agents/shopify/lister.ts proposeCleanup
  agents/shopify/analyst.ts weeklyReport + repricing decisions
  agents/shopify/scout.ts  productIdeas
  agents/shopify/marketer.ts contentPack
  pipeline.ts              run order, weekly resume
  chat.ts                  store-scoped chat; support + marketer tools
  routes.ts                new endpoints
web/
  state.ts, api.ts, main.ts, scene/bots.ts, scene/studio.ts, ui/panels.ts, ui/chat.ts, ui/settings.ts, index.html, styles.css
tests/ shopify/*.test.ts, agents/shopify/*.test.ts, + updates to existing tests
```

---

### Task 1: Store-scoped data, new tables, settings

**Files:** Modify `server/types.ts`, `server/db.ts`, `server/repo.ts`, `server/settings.ts` · Test `tests/repo.test.ts`, `tests/settings.test.ts`, new `tests/shopify/repo-shopify.test.ts`

**Interfaces — Produces:**
```ts
export type StoreId = 'etsy' | 'shopify';
export type AgentId = 'scout'|'maker'|'lister'|'analyst'|'hub'|'marketer'|'support';
export interface ShopifySettings { domain: string; multiplier: number; floor: number; ceilingUsd: number; autoPricing: boolean; tagAllowlist: string[]; feePct: number; feeFixedUsd: number; connectedAt: string | null }
// Settings gains: shopify: ShopifySettings   (defaults: domain 'w7x0g3-pg.myshopify.com', 2.3, 1.8, 120, true, allowlist above, 3, 0.30, null)
export type ProposalKind = 'cleanup' | 'draft' | 'price';
export interface ShopifyProposal { id: number; kind: ProposalKind; productGid: string; productTitle: string; before: unknown; after: unknown; status: 'pending'|'approved'|'sent_back'|'failed'; note: string|null; error: string|null }
export interface PriceChange { id: number; productGid: string; variantGid: string; oldPrice: string; newPrice: string; reason: string; at: string; undone: boolean }
export interface ContentItem { id: number; week: string; kind: 'pin'|'slideshow'|'google_title'|'ad'|'outreach'; payload: Record<string, unknown>; posted: boolean }
export interface WeeklyOutput { week: string; piece: 'report'|'repricing'|'ideas'|'pack'; payload: unknown }
```
Repo adds: `insertProposal`, `getProposal`, `listProposals(status?)`, `updateProposal`, `pendingProposalFor(productGid)`, `addPriceChange`, `priceChangesSince(productGid, iso)`, `listPriceChanges(limit)`, `markPriceChangeUndone`, `insertContentItems(week, items)`, `listContentItems(week?)`, `markPosted(id)`, `saveWeekly(week, piece, payload)`, `getWeekly(week, piece)`. Existing `addChat/recentChats/addInstruction/activeInstructions` gain a final `store: StoreId = 'etsy'` parameter (migration adds `store TEXT NOT NULL DEFAULT 'etsy'` via `ALTER TABLE` guarded by a column check). Secrets add `shopifyToken?: string`; `readShopifyToken(dir)`, `writeShopifyToken(dir, t)`.

- [ ] **Step 1: Failing tests:** settings defaults include `capUsd: 5` and the full `shopify` object above; migrations idempotent on a db created by the old schema (create old tables, run `migrate`, `store` column exists); chats/instructions are separated by store (`activeInstructions('scout','shopify')` excludes an Etsy instruction); proposal round-trip incl. JSON `before/after`; `priceChangesSince` filters by product and time; `getWeekly` returns null when missing; token round-trips and stays out of `readSecrets` callers' API output (covered in Task 9).
- [ ] **Step 2:** Run `npx vitest run tests/repo.test.ts tests/settings.test.ts tests/shopify` → FAIL.
- [ ] **Step 3:** Implement. Update existing tests that assert `capUsd: 3` to `5`.
- [ ] **Step 4:** Run the whole suite → PASS; `npm run typecheck` passes (fix exhaustive `AgentId` maps in web/server by adding the two IDs).
- [ ] **Step 5:** Commit `feat: store-scoped memory, shopify tables and settings`.

---

### Task 2: Shopify Admin API client

**Files:** Create `server/shopify/client.ts` · Test `tests/shopify/client.test.ts`

**Interfaces — Produces:**
```ts
export class ShopifyNotConnectedError extends Error {}   // 'Connect Shopify in Settings'
export class ShopifyAuthError extends Error {}           // 'Shopify rejected the access token'
export class ShopifyUserError extends Error {}           // message from userErrors
export interface ShopVariant { id: string; title: string; price: string; unitCost: number | null }
export interface ShopProduct { id: string; title: string; status: string; createdAt: string; productType: string; tags: string[]; descriptionHtml: string; seoTitle: string|null; seoDescription: string|null;
  options: { id: string; name: string; values: { id: string; name: string }[] }[]; variants: ShopVariant[]; imageUrls: string[] }
export interface ShopOrder { name: string; createdAt: string; totalUsd: number; lines: { productGid: string; title: string; quantity: number; unitPriceUsd: number }[]; fulfillmentStatus: string; tracking: { company: string|null; number: string|null; url: string|null }[] }
export interface CleanupChange { title: string; descriptionHtml: string; productType: string; tags: string[]; seoTitle: string; seoDescription: string;
  optionRenames: { optionId: string; name?: string; values: { id: string; name: string }[] }[] }
export function createShopify(cfg: { domain: string; token: () => string | null }, fetchFn = fetch): {
  shopName(): Promise<string>;
  productsToClean(createdAfterIso: string, markerTag: string): Promise<ShopProduct[]>;
  getProduct(gid: string): Promise<ShopProduct | null>;
  applyCleanup(gid: string, c: CleanupChange, addTags: string[]): Promise<void>;   // productUpdate + productOptionUpdate per rename + tagsAdd
  setPrices(productGid: string, prices: { variantId: string; price: string }[]): Promise<void>; // productVariantsBulkUpdate
  setStatus(gid: string, status: 'ACTIVE' | 'DRAFT'): Promise<void>;
  ordersSince(iso: string): Promise<ShopOrder[]>;          // paginates 100 at a time
  findOrder(name: string): Promise<ShopOrder | null>;      // query "name:#1001"
  storeInfo(): Promise<{ policies: { title: string; body: string }[]; pages: { title: string; body: string }[]; shippingRates: string[] }>;
};
```
Endpoint `https://{domain}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`, header `X-Shopify-Access-Token`. HTTP 401/403 → `ShopifyAuthError`; non-empty `userErrors`/`mediaUserErrors` → `ShopifyUserError`; GraphQL `errors` → `Error` with the first message. HTML is stripped to text in `storeInfo`.

- [ ] **Step 1: Failing tests** (fake fetch returning canned JSON, recording bodies): no token → `ShopifyNotConnectedError`; 401 → `ShopifyAuthError`; `productsToClean` sends a query filter containing `created_at:>` and `-tag:pawsease-cleaned` and maps `unitCost` null when absent; `applyCleanup` sends `productUpdate` then one `productOptionUpdate` per rename then `tagsAdd`, and throws `ShopifyUserError` if any returns `userErrors`; `setPrices` sends `productVariantsBulkUpdate` with string prices; `ordersSince` follows `pageInfo.hasNextPage`; `findOrder('1001')` and `findOrder('#1001')` both query `name:#1001`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. Before writing queries, check the field names against the Admin GraphQL reference for 2026-10 (the Shopify MCP schema tool or shopify.dev); note any deviation in a comment.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat: shopify admin api client`.

---

### Task 3: Guardrailed pricing

**Files:** Create `server/shopify/pricing.ts` · Test `tests/shopify/pricing.test.ts`

**Interfaces — Consumes:** Task 1 repo + settings, Task 2 `setPrices`. **Produces:**
```ts
export function startingPrice(cost: number, multiplier: number): string;            // ceil to .99
export function floorPrice(cost: number, floor: number): number;
export function clampPrice(oldPrice: number, proposed: number, cost: number, s: ShopifySettings, changedPctThisWeek: number): number | null; // null = no change allowed
export function needsDraft(cost: number, s: ShopifySettings): boolean;              // floorPrice > ceilingUsd
export async function applyPrices(deps: { repo; bus; shopify }, productGid: string, changes: { variantId: string; cost: number | null; oldPrice: string; newPrice: number }[], reason: string): Promise<PriceChange[]>;
export async function undoPriceChange(deps, changeId: number): Promise<void>;
```
`.99` rounding: `Math.ceil(x) - 0.01`, and if `x` is already ≤ that value use it (e.g. 38.89 → 38.99, 39.00 → 39.99, 39.99 → 39.99). When `autoPricing` is false, `applyPrices` creates a `price` proposal instead of writing.

- [ ] **Step 1: Failing tests:**
  ```ts
  expect(startingPrice(16.91, 2.3)).toBe('38.99');     // 38.893 → 38.99
  expect(startingPrice(10.02, 2.3)).toBe('23.99');
  expect(floorPrice(10, 1.8)).toBe(18);
  expect(clampPrice(40, 60, 10, s, 0)).toBe(50);        // +25% cap
  expect(clampPrice(40, 10, 10, s, 0)).toBe(30);        // −25% cap
  expect(clampPrice(20, 15, 10, s, 0)).toBe(18);        // floor 1.8× wins
  expect(clampPrice(40, 45, 10, s, 25)).toBeNull();     // already moved 25% this week
  expect(needsDraft(111.21, s)).toBe(true);             // 200.18 > 120
  ```
  `applyPrices` with a null cost → no write, one log line "no cost for <variant>"; with valid changes → one `setPrices` call and `price_changes` rows; with `autoPricing:false` → no write, one `price` proposal; `undoPriceChange` restores `oldPrice` and marks undone; undoing twice throws `'Already undone'`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement (the week's change % = |newest price − price 7 days ago| / price 7 days ago, from `priceChangesSince`). **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat: guardrailed autonomous pricing with undo`.

---

### Task 4: Copy check, prompts, Shopify Lister

**Files:** Create `server/shopify/copy.ts`, `server/agents/shopify/lister.ts`; modify `server/agents/prompts.ts` · Test `tests/shopify/copy.test.ts`, `tests/agents/shopify/lister.test.ts`, update `tests/agents/agents.test.ts`

**Interfaces — Produces:**
```ts
export class CopyRuleError extends Error {}
export function assertCleanCopy(text: string): void;   // throws CopyRuleError naming the phrase
// banned (case-insensitive, word-boundary): cure(s), cured, treat(s) anxiety, heal(s), relieve(s) pain, arthritis relief, vet[- ]approved, clinically, proven to, guaranteed to, limited time only, only \d+ left, \d+% off (unless a real discount is passed in), five-star, customers love
export function systemPrompt(agent: AgentId, instructions: string[], store: StoreId = 'etsy', shopName?: string): string;
export async function proposeCleanup(llm: Llm, p: ShopProduct, s: ShopifySettings, shopName: string, instructions: string[], note?: string): Promise<CleanupChange>;
```
`proposeCleanup` uses a loose schema, then: tags filtered to `s.tagAllowlist`; option renames may reference only existing option/value IDs (unknown IDs dropped); title ≤ 255; SEO title ≤ 70, SEO description ≤ 320 (trimmed at a word); `assertCleanCopy` on title + description + SEO; one retry with the violation listed, then `OutputError`.

- [ ] **Step 1: Failing tests:** `assertCleanCopy('Relieves arthritis pain')` throws; `'Soft raised rim for head support'` passes; Shopify prompt mentions the shop name and "dog" and does **not** contain the Etsy disclosure sentence or "printable"; Etsy prompt unchanged (existing test passes); `proposeCleanup` drops a tag not in the allowlist, drops a rename with an unknown option id, retries once on a banned phrase and then throws `OutputError` on a second violation, passes `note` into the user message.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS. **Step 5:** Commit `feat: shopify lister with copy rules`.

---

### Task 5: Shopify approvals

**Files:** Create `server/shopify/approvals.ts` · Test `tests/shopify/approvals.test.ts`

**Interfaces — Consumes:** Tasks 1–4. **Produces:**
```ts
export async function approveProposal(deps: { repo; bus; shopify }, id: number): Promise<ShopifyProposal>;
export function sendBackProposal(deps: { repo; bus }, id: number, note: string): ShopifyProposal;
```
- `cleanup`: re-read the product; if missing → status stays `pending`, `error` = "This product no longer exists in Shopify"; if its `options` IDs no longer match the proposal → error "This product changed in Shopify since the proposal; send it back to refresh". Else `applyCleanup(change, ['pawsease-cleaned'])`, then starting prices via `applyPrices` (reason "starting price") for variants with cost, then status `approved`. On any thrown error: status stays `pending`, `error` set, `log` event, error rethrown. The marker tag is added last, so a failure leaves the product un-marked.
- `draft`: `setStatus(gid,'DRAFT')`, status `approved`.
- `price`: `setPrices` with the stored prices, recorded as `price_changes`.
- Same in-flight guard and messages as Etsy approvals (`'This draft is already being approved'`, `'This draft was already handled'`, `'Tell the agents what to change'`).
- Emits `draft_resolved` with a new optional `store: 'shopify'` field on the event type.

- [ ] **Step 1: Failing tests:** approve cleanup calls apply then prices then returns `approved`; product deleted → rejects with the exact message, status `pending`, `error` saved, no `setPrices` call; option IDs changed → exact message; `applyCleanup` throwing `ShopifyUserError('Title too long')` → pending with that error and no marker tag added; draft proposal → `setStatus('DRAFT')`; send back with empty note throws; double approve guarded.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS. **Step 5:** Commit `feat: shopify approvals`.

---

### Task 6: Weekly report and repricing (Analyst)

**Files:** Create `server/agents/shopify/analyst.ts` · Test `tests/agents/shopify/analyst.test.ts`

**Interfaces — Produces:**
```ts
export interface WeeklyReport { week: string; orders7: number; revenue7: number; profit7: number; orders28: number; revenue28: number; best: { title: string; units: number }[]; noSales28: string[]; suggestions: string[] }
export function isoWeek(d: Date): string;                       // e.g. '2026-W48'
export function computeReport(orders7: ShopOrder[], orders28: ShopOrder[], products: ShopProduct[], s: ShopifySettings, week: string): Omit<WeeklyReport,'suggestions'>;
export async function weeklyReport(llm: Llm, shopify, s: ShopifySettings, instructions: string[], now?: Date): Promise<WeeklyReport>;
export function repricingPlan(report: WeeklyReport, products: ShopProduct[]): { productGid: string; factor: number; reason: string }[];
```
Profit = Σ(line price × qty − unit cost × qty) − orders × (feeFixedUsd) − revenue × feePct/100; lines with unknown cost count cost as 0 and add the note "cost missing for N items" to suggestions. Zero orders in 28 days → suggestions = `['No orders yet, so there is nothing to analyze. Focus on getting visitors.']` without a model call. Repricing: product with 0 units in 28 days and on sale ≥ 14 days → factor 0.9 ("no sales in 28 days"); ≥ 3 units in 7 days → 1.1 ("selling well"); else no entry. The pipeline (Task 8) passes the factor through `clampPrice`.

- [ ] **Step 1: Failing tests:** `isoWeek(new Date(2026,10,30))` is `'2026-W49'`; `computeReport` sums revenue/profit with fees (fixture with known numbers, assert exact values to the cent); zero orders → no llm call and the exact suggestion; `repricingPlan` gives 0.9 / 1.1 / nothing for the three cases and skips products younger than 14 days.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS. **Step 5:** Commit `feat: shopify weekly report and repricing plan`.

---

### Task 7: Scout ideas and Marketer content pack

**Files:** Create `server/agents/shopify/scout.ts`, `server/agents/shopify/marketer.ts` · Test `tests/agents/shopify/scout.test.ts`, `tests/agents/shopify/marketer.test.ts`

**Interfaces — Produces:**
```ts
export interface ProductIdea { title: string; why: string; searchTerms: string[]; targetPriceUsd: number; cjSearchUrl: string }
export function cjSearchUrl(terms: string): string;  // https://www.cjdropshipping.com/search/<words joined by +>.html, lowercase, non-alphanumerics removed
export async function productIdeas(llm: Llm, existingTitles: string[], report: WeeklyReport | null, instructions: string[]): Promise<ProductIdea[]>;  // web_search tool, 3–5, dedupe via isDuplicate from agents/scout
export async function contentPack(llm: Llm, products: ShopProduct[], report: WeeklyReport | null, shopName: string, instructions: string[], log: (t: string) => void): Promise<Omit<ContentItem,'id'|'posted'|'week'>[]>;
export function writePackFiles(items: ContentItem[], dir: string): void;  // marketing/<week>/<kind>-<n>.txt
```
Pack sizes: 10 `pin` {title ≤100, description ≤500, imageUrl, board, link}, 4 `slideshow` {slides: string[5], caption, hashtags: string[] ≤10, imageUrls}, one `google_title` per active product {productGid, current, suggested ≤150}, 3 `ad` per featured product (the two best sellers, else the two newest) {productGid, primaryText ≤125, headline ≤40}, 3 `outreach` {message ≤600}. Links must be `https://{domain}/products/{handle}` for a known product. Any item whose image URL isn't in that product's `imageUrls`, or whose link isn't known, is dropped with a log line. Every text field passes `assertCleanCopy`; failing items are dropped with a log line, not retried.

- [ ] **Step 1: Failing tests:** `cjSearchUrl('Dog Anxiety Vest!')` → `https://www.cjdropshipping.com/search/dog+anxiety+vest.html`; ideas that duplicate an existing title are dropped; pack drops a pin with an unknown image URL and logs it; drops an item with "cures anxiety"; enforces length limits by trimming at a word boundary; `writePackFiles` writes one file per item.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS. **Step 5:** Commit `feat: shopify scout ideas and marketer content pack`.

---

### Task 8: Pipeline order, weekly resume, scheduler

**Files:** Modify `server/pipeline.ts`, `server/index.ts` · Test `tests/pipeline.test.ts` (extend), new `tests/shopify/pipeline-shopify.test.ts`

**Interfaces — Consumes:** Tasks 2–7. **Produces:** `runPipeline(deps: PipelineDeps & { shopify?: ShopifyApi; now?: () => Date; marketingDir: string })` (same return). New exported `runShopifyCleanup(deps)` and `runWeekly(deps, { force?: boolean })` used by routes.

Order and rules exactly as in Global Constraints:
- Cleanup: for each product from `productsToClean(connectedAt, 'pawsease-cleaned')` without a pending proposal, `proposeCleanup` → `insertProposal('cleanup')`; if any variant `needsDraft` → also a `draft` proposal. Log "Lister proposed a cleanup for <title>".
- Weekly runs when local day is Monday or `force`; each piece skipped if `getWeekly(week, piece)` exists; repricing applies `repricingPlan` through `clampPrice` + `applyPrices`.
- Shopify errors (`ShopifyNotConnectedError`, `ShopifyAuthError`) log the message and skip the rest of the Shopify work; the Etsy pipeline still runs. `CapReachedError` stops everything as today.
- Emits `agent_status` for `marketer` and `support` like the others; handoffs analyst→scout→marketer on Mondays.

- [ ] **Step 1: Failing tests:** no token → log "Connect Shopify in Settings" and Etsy drafts still produced; Monday run saves all four weekly pieces in order; cap hit during `ideas` → `report` and `repricing` saved, `ideas` and `pack` missing; next run (fresh cap) saves only `ideas` and `pack` (spy shows `weeklyReport` not called again); Tuesday run skips weekly; `force` runs weekly on Tuesday; existing pipeline tests still pass.
- [ ] **Step 2:** FAIL. **Step 3:** Implement; wire the Shopify client and `marketingDir` (`<root>/marketing`) in `index.ts`; add `marketing` to `.gitignore`. **Step 4:** PASS. **Step 5:** Commit `feat: pipeline runs shopify cleanup and weekly jobs`.

---

### Task 9: Chat per store, Support and Marketer tools, routes

**Files:** Modify `server/chat.ts`, `server/routes.ts` · Test `tests/chat.test.ts` (extend), `tests/routes.test.ts` (extend)

**Interfaces — Produces:**
- `chatWithAgent(deps & { shopify? }, agent, text, store: StoreId = 'etsy')`. `support` and `marketer` always use `'shopify'`.
- Support tools: `store_policies()` → policies, pages and shipping rates from `storeInfo()` (cached 10 minutes); `find_order({ orderNumber })` → name, status, fulfillment status, tracking only. Marketer tools: `shop_products()` → titles, prices, handles, image URLs; `save_instruction` as today (store-scoped).
- Routes (all behind the existing origin/host/JSON guard):
  - `PUT /api/secrets/shopify {token}` → 204; sets `shopify.connectedAt` the first time a token is saved
  - `POST /api/shopify/test` → `{ shopName }`, or 400 with the client error message
  - `PUT /api/settings` accepts `shopify` partial: multiplier 1.8–5, floor 1.5–3 and ≤ multiplier, ceilingUsd 20–1000, autoPricing bool, tagAllowlist ≤ 20 strings
  - `GET /api/shopify/proposals` · `POST /api/shopify/proposals/:id/approve` · `POST /api/shopify/proposals/:id/send-back {note}`
  - `GET /api/shopify/price-changes` · `POST /api/shopify/price-changes/:id/undo`
  - `GET /api/marketing?week=` · `POST /api/marketing/:id/posted`
  - `GET /api/reports` (latest report + ideas)
  - `POST /api/shopify/check` (cleanup now) · `POST /api/weekly/run` (force weekly), both 409 while a run is going
  - `POST /api/chat {agent, text, store}`
  - `GET /api/state` adds `shopifyConnected`, `pendingProposals`, never the token

- [ ] **Step 1: Failing tests:** chat history and instructions don't leak between stores; Support's `find_order` result has no address or payment fields even if the client returns them; the token never appears in any `/api/state` body; approve route returns 400 with the client's message when the product is gone; settings rejects floor > multiplier; `POST /api/weekly/run` → 409 while running.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS. **Step 5:** Commit `feat: support and marketer chat, shopify routes`.

---

### Task 10: Control room UI

**Files:** Modify `web/state.ts`, `web/api.ts`, `web/main.ts`, `web/scene/bots.ts`, `web/scene/studio.ts`, `web/ui/panels.ts`, `web/ui/chat.ts`, `web/ui/settings.ts`, `web/index.html`, `web/styles.css` · Test `tests/web/state.test.ts` (extend)

- **Desks:** six desks on the arc (angles evenly spaced from 160° to 20°): scout, maker, lister, analyst, marketer, support; hub in the centre. `LOOKS.marketer` coral `#ff7a8a` with a megaphone prop (cone + handle in the right hand); `LOOKS.support` teal `#3fc1b0` with a headset (band torus over the head + small mic boom). Pipeline paths gain analyst→marketer.
- **Side panel tabs:** "Waiting for your OK" (Etsy drafts + Shopify proposals, each labelled Etsy/Shopify; Shopify cleanup cards show photo 1 and a before → after list of changed fields; draft cards say "Hide this product?"), "Marketing" (this week's items grouped by kind, Copy button per field, "Mark as posted"), "Reports" (latest report numbers, suggestions, ideas with CJ links, price changes with Undo).
- **Chat:** an Etsy/Shopify switch shown for scout, maker, lister, analyst, hub; hidden for marketer and support (always Shopify).
- **Settings:** Shopify section (store address, token field write-only with "Saved", Test connection, multiplier, floor, ceiling, "Let agents set prices" switch, help text listing the scopes and the steps to create the custom app); buttons "Check Shopify now", "Run weekly now".
- `reduce` handles `draft_resolved` with `store: 'shopify'` by removing that proposal.

- [ ] **Step 1: Failing tests** for `reduce`: snapshot with proposals fills `proposals`; `draft_resolved {store:'shopify'}` removes the proposal, not an Etsy draft with the same id; chat events for `marketer` append to its thread.
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS; `npm run build` succeeds; run `npm run demo` and take one screenshot of the room to check six desks and the tabs render (the fake LLM gains canned outputs for the new agents and a fake Shopify client when `--demo`).
- [ ] **Step 5:** Commit `feat: control room desks, tabs and shopify settings`.

---

### Task 11: README

**Files:** Modify `README.md`

- [ ] **Step 1:** Add a "Shopify mode" section: create the custom app (Settings → Apps → Develop apps, or the Dev Dashboard if Shopify shows that instead), the scopes list, paste the token, Test connection; what runs daily and on Mondays; that prices change automatically within the guardrails and how to Undo or turn it off; that marketing posts are prepared, not published; how to use Support.
- [ ] **Step 2:** Full suite and typecheck pass. Commit `docs: shopify mode guide`.
