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
`;

export function migrate(db: Db): void { db.exec(SCHEMA); }

export function openDb(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  if (path !== ':memory:') db.exec('PRAGMA journal_mode = WAL');
  migrate(db);
  return db;
}
