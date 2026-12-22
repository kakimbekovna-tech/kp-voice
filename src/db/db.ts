import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { env } from "../config/env.js";

/** Дублирует schema.sql — чтобы dist работал без копирования .sql. */
const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS products_tariffs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sku TEXT,
  code TEXT,
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'service'
    CHECK (category IN ('product', 'service', 'package', 'buyer_fee')),
  unit TEXT NOT NULL DEFAULT 'шт',
  base_price_kzt INTEGER NOT NULL DEFAULT 0,
  default_markup_pct REAL NOT NULL DEFAULT 0,
  aliases_json TEXT NOT NULL DEFAULT '[]',
  is_active INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_products_active ON products_tariffs(is_active);
CREATE INDEX IF NOT EXISTS idx_products_code ON products_tariffs(code);
CREATE INDEX IF NOT EXISTS idx_products_sku ON products_tariffs(sku);
CREATE UNIQUE INDEX IF NOT EXISTS idx_products_code_unique
  ON products_tariffs(code) WHERE code IS NOT NULL AND code != '';

CREATE TABLE IF NOT EXISTS price_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  rule_type TEXT NOT NULL DEFAULT 'markup_pct',
  value_num REAL NOT NULL DEFAULT 0,
  applies_to_category TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS proposals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  draft_number TEXT NOT NULL UNIQUE,
  client_name TEXT,
  company TEXT,
  project_goal TEXT,
  summary TEXT,
  transcript TEXT,
  draft_text TEXT,
  calculated_json TEXT NOT NULL,
  total_kzt INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT '₸',
  created_by_telegram_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_proposals_draft ON proposals(draft_number);

CREATE TABLE IF NOT EXISTS proposal_version_history (
  proposal_id TEXT PRIMARY KEY,
  versions_json TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS user_active_sessions (
  telegram_user_id INTEGER PRIMARY KEY,
  history_id TEXT NOT NULL,
  draft_json TEXT NOT NULL,
  force_patch INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`;

let dbInstance: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;

  const dbPath = path.resolve(env.DB_PATH);
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });

  const db = new DatabaseSync(dbPath);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(SCHEMA_SQL);

  dbInstance = db;
  return db;
}

export function closeDb(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}
