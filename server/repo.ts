import type { Db } from './db';
import type { AgentId, ContentItem, ContentKind, CostRow, Draft, DraftStatus, Idea, PriceChange, Product, ProposalKind, Sale, ShopifyProposal, StoreId, WeeklyPiece } from './types';

const now = () => new Date().toISOString();
const j = (v: unknown) => JSON.stringify(v);

/* eslint-disable @typescript-eslint/no-explicit-any */
const toDraft = (r: any): Draft => ({ id: r.id, productId: r.product_id, title: r.title, tags: JSON.parse(r.tags), description: r.description,
  priceCents: r.price_cents, status: r.status, note: r.note, etsyListingId: r.etsy_listing_id });
const toProduct = (r: any): Product => ({ id: r.id, ideaId: r.idea_id, spec: JSON.parse(r.spec), pdfPaths: JSON.parse(r.pdf_paths), imagePaths: JSON.parse(r.image_paths) });
const toIdea = (r: any): Idea => ({ id: r.id, runId: r.run_id, title: r.title, niche: r.niche, keywords: JSON.parse(r.keywords),
  priceLowCents: r.price_low_cents, priceHighCents: r.price_high_cents, rationale: r.rationale });

const toProposal = (r: any): ShopifyProposal => ({ id: r.id, kind: r.kind, productGid: r.product_gid, productTitle: r.product_title,
  before: JSON.parse(r.before), after: JSON.parse(r.after), status: r.status, note: r.note, error: r.error });
const toPriceChange = (r: any): PriceChange => ({ id: r.id, productGid: r.product_gid, variantGid: r.variant_gid, oldPrice: r.old_price,
  newPrice: r.new_price, reason: r.reason, at: r.at, undone: !!r.undone });

export class Repo {
  constructor(readonly db: Db) {}

  getSetting(key: string): string | undefined {
    return (this.db.prepare('SELECT value FROM settings WHERE key=?').get(key) as any)?.value;
  }
  putSetting(key: string, value: string): void {
    this.db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, value);
  }

  insertIdea(i: Omit<Idea, 'id'>): number {
    return Number(this.db.prepare('INSERT INTO ideas(run_id,title,niche,keywords,price_low_cents,price_high_cents,rationale,created_at) VALUES(?,?,?,?,?,?,?,?)')
      .run(i.runId, i.title, i.niche, j(i.keywords), i.priceLowCents, i.priceHighCents, i.rationale, now()).lastInsertRowid);
  }
  getIdea(id: number): Idea | undefined { const r = this.db.prepare('SELECT * FROM ideas WHERE id=?').get(id); return r ? toIdea(r) : undefined; }

  insertProduct(p: Omit<Product, 'id'>): number {
    return Number(this.db.prepare('INSERT INTO products(idea_id,spec,pdf_paths,image_paths,created_at) VALUES(?,?,?,?,?)')
      .run(p.ideaId, j(p.spec), j(p.pdfPaths), j(p.imagePaths), now()).lastInsertRowid);
  }
  getProduct(id: number): Product | undefined { const r = this.db.prepare('SELECT * FROM products WHERE id=?').get(id); return r ? toProduct(r) : undefined; }
  allProductTitles(): string[] {
    return (this.db.prepare('SELECT DISTINCT i.title FROM products p JOIN ideas i ON i.id=p.idea_id').all() as any[]).map(r => r.title);
  }

  insertDraft(d: Pick<Draft, 'productId' | 'title' | 'tags' | 'description' | 'priceCents'>): number {
    return Number(this.db.prepare('INSERT INTO drafts(product_id,title,tags,description,price_cents,created_at) VALUES(?,?,?,?,?,?)')
      .run(d.productId, d.title, j(d.tags), d.description, d.priceCents, now()).lastInsertRowid);
  }
  getDraft(id: number): Draft | undefined { const r = this.db.prepare('SELECT * FROM drafts WHERE id=?').get(id); return r ? toDraft(r) : undefined; }
  listDrafts(status?: DraftStatus): Draft[] {
    const rows = status ? this.db.prepare('SELECT * FROM drafts WHERE status=? ORDER BY id').all(status) : this.db.prepare('SELECT * FROM drafts ORDER BY id').all();
    return rows.map(toDraft);
  }
  updateDraft(id: number, patch: Partial<Pick<Draft, 'title' | 'tags' | 'description' | 'priceCents' | 'status' | 'note' | 'etsyListingId'>>): void {
    const cols: Record<string, string> = { title: 'title', tags: 'tags', description: 'description', priceCents: 'price_cents', status: 'status', note: 'note', etsyListingId: 'etsy_listing_id' };
    const keys = Object.keys(patch) as (keyof typeof patch)[];
    if (!keys.length) return;
    const vals = keys.map(k => (k === 'tags' ? j(patch[k]) : (patch[k] ?? null)));
    this.db.prepare(`UPDATE drafts SET ${keys.map(k => cols[k] + '=?').join(',')} WHERE id=?`).run(...vals, id);
  }

  startRun(): number { return Number(this.db.prepare("INSERT INTO runs(started_at,status) VALUES(?, 'running')").run(now()).lastInsertRowid); }
  finishRun(id: number, status: 'finished' | 'stopped' | 'failed', reason?: string): void {
    this.db.prepare('UPDATE runs SET status=?, reason=?, finished_at=? WHERE id=?').run(status, reason ?? null, now(), id);
  }
  runningRun(): { id: number } | null { return (this.db.prepare("SELECT id FROM runs WHERE status='running' ORDER BY id DESC LIMIT 1").get() as any) ?? null; }
  failRunningRuns(reason: string): number {
    return this.db.prepare("UPDATE runs SET status='failed', reason=?, finished_at=? WHERE status='running'").run(reason, now()).changes as number;
  }
  getRun(id: number): { id: number; status: string; reason: string | null } | undefined { return this.db.prepare('SELECT id,status,reason FROM runs WHERE id=?').get(id) as any; }

  addCost(c: CostRow): void {
    this.db.prepare('INSERT INTO costs(at,agent,model,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,usd) VALUES(?,?,?,?,?,?,?,?)')
      .run(c.at ?? now(), c.agent, c.model, c.inputTokens, c.outputTokens, c.cacheReadTokens, c.cacheWriteTokens, c.usd);
  }
  costsSince(iso: string): number { return (this.db.prepare('SELECT COALESCE(SUM(usd),0) s FROM costs WHERE at>=?').get(iso) as any).s; }

  addChat(agent: AgentId, role: 'user' | 'agent', text: string, store: StoreId = 'etsy'): void {
    this.db.prepare('INSERT INTO chats(agent,role,text,at,store) VALUES(?,?,?,?,?)').run(agent, role, text, now(), store);
  }
  recentChats(agent: AgentId, limit: number, store: StoreId = 'etsy'): { role: 'user' | 'agent'; text: string }[] {
    return (this.db.prepare('SELECT role,text FROM chats WHERE agent=? AND store=? ORDER BY id DESC LIMIT ?').all(agent, store, limit) as any[]).reverse().map(r => ({ role: r.role, text: r.text }));
  }

  addInstruction(agent: AgentId | null, text: string, store: StoreId = 'etsy'): void {
    this.db.prepare('INSERT INTO instructions(agent,text,at,store) VALUES(?,?,?,?)').run(agent, text, now(), store);
  }
  activeInstructions(agent: AgentId, store: StoreId = 'etsy'): string[] {
    return (this.db.prepare('SELECT text FROM instructions WHERE active=1 AND store=? AND (agent=? OR agent IS NULL) ORDER BY id').all(store, agent) as any[]).map(r => r.text);
  }

  insertProposal(p: { kind: ProposalKind; productGid: string; productTitle: string; before: unknown; after: unknown }): number {
    return Number(this.db.prepare('INSERT INTO shopify_proposals(kind,product_gid,product_title,before,after,created_at) VALUES(?,?,?,?,?,?)')
      .run(p.kind, p.productGid, p.productTitle, j(p.before), j(p.after), now()).lastInsertRowid);
  }
  getProposal(id: number): ShopifyProposal | undefined { const r = this.db.prepare('SELECT * FROM shopify_proposals WHERE id=?').get(id); return r ? toProposal(r) : undefined; }
  listProposals(status?: ShopifyProposal['status']): ShopifyProposal[] {
    const rows = status ? this.db.prepare('SELECT * FROM shopify_proposals WHERE status=? ORDER BY id').all(status) : this.db.prepare('SELECT * FROM shopify_proposals ORDER BY id').all();
    return rows.map(toProposal);
  }
  updateProposal(id: number, patch: Partial<Pick<ShopifyProposal, 'status' | 'note' | 'error' | 'after'>>): void {
    const cols: Record<string, string> = { status: 'status', note: 'note', error: 'error', after: 'after' };
    const keys = Object.keys(patch) as (keyof typeof patch)[];
    if (!keys.length) return;
    const vals = keys.map(k => (k === 'after' ? j(patch[k]) : (patch[k] ?? null))) as any[];
    this.db.prepare(`UPDATE shopify_proposals SET ${keys.map(k => cols[k] + '=?').join(',')} WHERE id=?`).run(...vals, id);
  }
  pendingProposalFor(productGid: string): ShopifyProposal | null {
    const r = this.db.prepare("SELECT * FROM shopify_proposals WHERE product_gid=? AND status IN ('pending','sent_back') ORDER BY id DESC LIMIT 1").get(productGid);
    return r ? toProposal(r) : null;
  }

  addPriceChange(c: Omit<PriceChange, 'id' | 'undone' | 'at'> & { at?: string }): number {
    return Number(this.db.prepare('INSERT INTO price_changes(product_gid,variant_gid,old_price,new_price,reason,at) VALUES(?,?,?,?,?,?)')
      .run(c.productGid, c.variantGid, c.oldPrice, c.newPrice, c.reason, c.at ?? now()).lastInsertRowid);
  }
  priceChangesSince(productGid: string, iso: string): PriceChange[] {
    return this.db.prepare('SELECT * FROM price_changes WHERE product_gid=? AND at>=? AND undone=0 ORDER BY id').all(productGid, iso).map(toPriceChange);
  }
  listPriceChanges(limit: number): PriceChange[] { return this.db.prepare('SELECT * FROM price_changes ORDER BY id DESC LIMIT ?').all(limit).map(toPriceChange); }
  getPriceChange(id: number): PriceChange | undefined { const r = this.db.prepare('SELECT * FROM price_changes WHERE id=?').get(id); return r ? toPriceChange(r) : undefined; }
  markPriceChangeUndone(id: number): void { this.db.prepare('UPDATE price_changes SET undone=1 WHERE id=?').run(id); }

  insertContentItems(week: string, items: { kind: ContentKind; payload: Record<string, unknown> }[]): void {
    const st = this.db.prepare('INSERT INTO content_items(week,kind,payload) VALUES(?,?,?)');
    for (const it of items) st.run(week, it.kind, j(it.payload));
  }
  listContentItems(week?: string): ContentItem[] {
    const rows = week ? this.db.prepare('SELECT * FROM content_items WHERE week=? ORDER BY id').all(week) : this.db.prepare('SELECT * FROM content_items ORDER BY id').all();
    return rows.map((r: any) => ({ id: r.id, week: r.week, kind: r.kind, payload: JSON.parse(r.payload), posted: !!r.posted }));
  }
  markPosted(id: number): void { this.db.prepare('UPDATE content_items SET posted=1 WHERE id=?').run(id); }

  saveWeekly(week: string, piece: WeeklyPiece, payload: unknown): void {
    this.db.prepare('INSERT INTO weekly_outputs(week,piece,payload) VALUES(?,?,?) ON CONFLICT(week,piece) DO UPDATE SET payload=excluded.payload').run(week, piece, j(payload));
  }
  getWeekly<T = unknown>(week: string, piece: WeeklyPiece): T | null {
    const r = this.db.prepare('SELECT payload FROM weekly_outputs WHERE week=? AND piece=?').get(week, piece) as any;
    return r ? JSON.parse(r.payload) : null;
  }
  latestWeekly<T = unknown>(piece: WeeklyPiece): { week: string; payload: T } | null {
    const r = this.db.prepare('SELECT week,payload FROM weekly_outputs WHERE piece=? ORDER BY week DESC LIMIT 1').get(piece) as any;
    return r ? { week: r.week, payload: JSON.parse(r.payload) } : null;
  }

  upsertSale(s: Sale): boolean {
    return this.db.prepare('INSERT OR IGNORE INTO sales(receipt_id,listing_id,title,amount_cents,sold_at) VALUES(?,?,?,?,?)')
      .run(s.receiptId, s.listingId, s.title, s.amountCents, s.soldAt).changes as number > 0;
  }
  salesSince(iso: string): Sale[] {
    return (this.db.prepare('SELECT * FROM sales WHERE sold_at>=? ORDER BY sold_at').all(iso) as any[])
      .map(r => ({ receiptId: r.receipt_id, listingId: r.listing_id, title: r.title, amountCents: r.amount_cents, soldAt: r.sold_at }));
  }

  addActivity(text: string): void { this.db.prepare('INSERT INTO activity(at,text) VALUES(?,?)').run(now(), text); }
  recentActivity(limit: number): { at: string; text: string }[] { return this.db.prepare('SELECT at,text FROM activity ORDER BY id DESC LIMIT ?').all(limit) as any; }
}
