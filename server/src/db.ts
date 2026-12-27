import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { config } from './config.js';

let dbInstance: DatabaseSync | null = null;

export function getDb(customPath?: string): DatabaseSync {
  if (dbInstance && !customPath) return dbInstance;
  const targetPath = customPath || config.dbPath;
  if (targetPath !== ':memory:') {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  }
  const db = new DatabaseSync(targetPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  initSchema(db);
  seedDefaults(db);
  if (!customPath) {
    dbInstance = db;
  }
  return db;
}

export function resetDbInstance(): void {
  if (dbInstance) {
    try {
      dbInstance.close();
    } catch {
      // ignore
    }
    dbInstance = null;
  }
}

function initSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('fan', 'admin')),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS matches (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      team_a TEXT NOT NULL,
      team_b TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'live',
      current_innings INTEGER NOT NULL DEFAULT 1,
      max_overs INTEGER NOT NULL DEFAULT 5,
      target_runs INTEGER,
      cycle INTEGER NOT NULL DEFAULT 1,
      last_seq INTEGER NOT NULL DEFAULT 0,
      last_reset_seq INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS balls (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      match_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      cycle INTEGER NOT NULL DEFAULT 1,
      innings INTEGER NOT NULL,
      over_num INTEGER NOT NULL,
      ball_in_over INTEGER NOT NULL,
      batsman TEXT NOT NULL,
      non_striker TEXT NOT NULL,
      bowler TEXT NOT NULL,
      runs_off_bat INTEGER NOT NULL,
      extras INTEGER NOT NULL DEFAULT 0,
      extra_type TEXT,
      is_legal INTEGER NOT NULL DEFAULT 1,
      is_wicket INTEGER NOT NULL DEFAULT 0,
      wicket_type TEXT,
      dismissed_player TEXT,
      total_runs INTEGER NOT NULL,
      total_wickets INTEGER NOT NULL,
      legal_balls INTEGER NOT NULL,
      commentary TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(match_id, seq)
    );

    CREATE INDEX IF NOT EXISTS idx_balls_match_seq ON balls(match_id, seq);
    CREATE INDEX IF NOT EXISTS idx_balls_match_cycle ON balls(match_id, cycle, seq);
    CREATE INDEX IF NOT EXISTS idx_balls_match_innings_over ON balls(match_id, cycle, innings, over_num);

    CREATE TABLE IF NOT EXISTS predictions (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      cycle INTEGER NOT NULL DEFAULT 1,
      innings INTEGER NOT NULL,
      over_num INTEGER NOT NULL,
      bucket TEXT NOT NULL CHECK(bucket IN ('0-5', '6-10', '11+')),
      points_awarded INTEGER,
      created_at TEXT NOT NULL,
      UNIQUE(match_id, user_id, cycle, innings, over_num)
    );

    CREATE INDEX IF NOT EXISTS idx_predictions_match_over ON predictions(match_id, cycle, innings, over_num);

    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      user_name TEXT NOT NULL,
      user_role TEXT NOT NULL,
      text TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_chat_match_created ON chat_messages(match_id, created_at);

    CREATE TABLE IF NOT EXISTS innings_summaries (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL,
      innings INTEGER NOT NULL,
      cycle INTEGER NOT NULL DEFAULT 1,
      batting_team TEXT NOT NULL,
      total_runs INTEGER NOT NULL,
      total_wickets INTEGER NOT NULL,
      overs TEXT NOT NULL,
      highlights_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);

  // Safe migrations for existing persisted DBs
  const ensureColumn = (table: string, col: string, def: string) => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === col)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def};`);
    }
  };
  ensureColumn('matches', 'last_reset_seq', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('balls', 'cycle', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('predictions', 'cycle', 'INTEGER NOT NULL DEFAULT 1');
}

function seedDefaults(db: DatabaseSync): void {
  const now = new Date().toISOString();

  // Seed demo match
  const demoMatch = db.prepare('SELECT id FROM matches WHERE id = ?').get('demo');
  if (!demoMatch) {
    db.prepare(`
      INSERT INTO matches (id, title, team_a, team_b, status, current_innings, max_overs, cycle, last_seq, last_reset_seq, created_at)
      VALUES (?, ?, ?, ?, 'live', 1, 5, 1, 0, 0, ?)
    `).run('demo', 'IND vs AUS · T5 Live Clash', 'IND', 'AUS', now);
  }

  // Only seed default demo credentials when explicitly enabled (disabled in production by default)
  if (!config.seedDemoUsers) {
    return;
  }

  const adminEmail = 'admin@krikbuzz.live';
  const existingAdmin = db.prepare('SELECT id FROM users WHERE email = ?').get(adminEmail);
  if (!existingAdmin) {
    const hash = bcrypt.hashSync('Admin@1234', 10);
    db.prepare(`
      INSERT INTO users (id, email, password_hash, name, role, created_at)
      VALUES (?, ?, ?, ?, 'admin', ?)
    `).run(crypto.randomUUID(), adminEmail, hash, 'Match Admin', now);
  }

  const fanEmail = 'fan@krikbuzz.live';
  const existingFan = db.prepare('SELECT id FROM users WHERE email = ?').get(fanEmail);
  if (!existingFan) {
    const hash = bcrypt.hashSync('Fan@1234', 10);
    db.prepare(`
      INSERT INTO users (id, email, password_hash, name, role, created_at)
      VALUES (?, ?, ?, ?, 'fan', ?)
    `).run(crypto.randomUUID(), fanEmail, hash, 'Cricket Fan', now);
  }
}
