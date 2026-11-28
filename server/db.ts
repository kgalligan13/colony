import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

// Node's built-in SQLite: nothing to compile during `npm install`, on any operating system.
export type Db = DatabaseSync;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS runs (id INTEGER PRIMARY KEY, started_at TEXT NOT NULL, finished_at TEXT, status TEXT NOT NULL, reason TEXT);
CREATE TABLE IF NOT EXISTS ideas (id INTEGER PRIMARY KEY, run_id INTEGER NOT NULL, title TEXT NOT NULL, niche TEXT NOT NULL, keywords TEXT NOT NULL,
  price_low_cents INTEGER NOT NULL, price_high_cents INTEGER NOT NULL, rationale TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS products (id INTEGER PRIMARY KEY, idea_id INTEGER NOT NULL, spec TEXT NOT NULL, pdf_paths TEXT NOT NULL, image_paths TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS drafts (id INTEGER PRIMARY KEY, product_id INTEGER NOT NULL, title TEXT NOT NULL, tags TEXT NOT NULL, description TEXT NOT NULL,
  price_cents INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending', note TEXT, etsy_listing_id INTEGER, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS costs (id INTEGER PRIMARY KEY, at TEXT NOT NULL, agent TEXT NOT NULL, model TEXT NOT NULL, input_tokens INTEGER NOT NULL,
  output_tokens INTEGER NOT NULL, cache_read_tokens INTEGER NOT NULL, cache_write_tokens INTEGER NOT NULL, usd REAL NOT NULL);
CREATE TABLE IF NOT EXISTS chats (id INTEGER PRIMARY KEY, agent TEXT NOT NULL, role TEXT NOT NULL, text TEXT NOT NULL, at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS instructions (id INTEGER PRIMARY KEY, agent TEXT, text TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sales (id INTEGER PRIMARY KEY, receipt_id INTEGER NOT NULL, listing_id INTEGER NOT NULL, title TEXT NOT NULL,
  amount_cents INTEGER NOT NULL, sold_at TEXT NOT NULL, UNIQUE(receipt_id, listing_id));
CREATE TABLE IF NOT EXISTS activity (id INTEGER PRIMARY KEY, at TEXT NOT NULL, text TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS shopify_proposals (id INTEGER PRIMARY KEY, kind TEXT NOT NULL, product_gid TEXT NOT NULL, product_title TEXT NOT NULL,
  before TEXT NOT NULL, after TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', note TEXT, error TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS price_changes (id INTEGER PRIMARY KEY, product_gid TEXT NOT NULL, variant_gid TEXT NOT NULL, old_price TEXT NOT NULL,
  new_price TEXT NOT NULL, reason TEXT NOT NULL, at TEXT NOT NULL, undone INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS content_items (id INTEGER PRIMARY KEY, week TEXT NOT NULL, kind TEXT NOT NULL, payload TEXT NOT NULL, posted INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS weekly_outputs (week TEXT NOT NULL, piece TEXT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(week, piece));
`;

export function migrate(db: Db): void {
  db.exec(SCHEMA);
  // Older databases: add the store column to chats and instructions.
  for (const table of ['chats', 'instructions']) {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
    if (!cols.some(c => c.name === 'store')) db.exec(`ALTER TABLE ${table} ADD COLUMN store TEXT NOT NULL DEFAULT 'etsy'`);
  }
}

export function openDb(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  if (path !== ':memory:') db.exec('PRAGMA journal_mode = WAL');
  migrate(db);
  return db;
}
