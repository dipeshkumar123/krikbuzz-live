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
      muted_until TEXT,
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
      slow_mode_sec INTEGER NOT NULL DEFAULT 0,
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

    CREATE TABLE IF NOT EXISTS ball_predictions (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      cycle INTEGER NOT NULL DEFAULT 1,
      target_seq INTEGER NOT NULL,
      outcome TEXT NOT NULL CHECK(outcome IN ('dot', '1', '2', '4', '6', 'wicket')),
      points_awarded INTEGER,
      created_at TEXT NOT NULL,
      UNIQUE(match_id, user_id, target_seq)
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      user_name TEXT NOT NULL,
      user_role TEXT NOT NULL,
      text TEXT NOT NULL,
      is_pinned INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_chat_match_created ON chat_messages(match_id, created_at);

    CREATE TABLE IF NOT EXISTS chat_reactions (
      message_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      emoji TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (message_id, user_id, emoji)
    );

    CREATE TABLE IF NOT EXISTS chat_reports (
      id TEXT PRIMARY KEY,
      message_id TEXT NOT NULL,
      reporter_id TEXT NOT NULL,
      reason TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS polls (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL,
      cycle INTEGER NOT NULL DEFAULT 1,
      over_num INTEGER,
      question TEXT NOT NULL,
      options_json TEXT NOT NULL,
      created_by TEXT NOT NULL,
      is_open INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS poll_votes (
      poll_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      option_index INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (poll_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS over_recaps (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL,
      cycle INTEGER NOT NULL DEFAULT 1,
      innings INTEGER NOT NULL,
      over_num INTEGER NOT NULL,
      runs INTEGER NOT NULL,
      wickets INTEGER NOT NULL,
      summary TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(match_id, cycle, innings, over_num)
    );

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

    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id TEXT PRIMARY KEY,
      endpoint TEXT UNIQUE NOT NULL,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      user_id TEXT,
      wickets INTEGER NOT NULL DEFAULT 1,
      boundaries INTEGER NOT NULL DEFAULT 0,
      innings_end INTEGER NOT NULL DEFAULT 1,
      match_start INTEGER NOT NULL DEFAULT 0,
      followed_team TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_preferences (
      user_id TEXT PRIMARY KEY,
      followed_teams_json TEXT NOT NULL DEFAULT '[]',
      followed_players_json TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS leagues (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      code TEXT UNIQUE NOT NULL,
      owner_id TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS league_members (
      league_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      joined_at TEXT NOT NULL,
      PRIMARY KEY (league_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS watch_rooms (
      id TEXT PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      match_id TEXT NOT NULL,
      name TEXT NOT NULL,
      host_id TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS match_reminders (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL,
      match_title TEXT NOT NULL,
      remind_at TEXT,
      endpoint TEXT,
      user_id TEXT,
      sent INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS quiz_attempts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      quiz_date TEXT NOT NULL,
      score INTEGER NOT NULL,
      total INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(user_id, quiz_date)
    );

    CREATE TABLE IF NOT EXISTS user_streaks (
      user_id TEXT PRIMARY KEY,
      current_streak INTEGER NOT NULL DEFAULT 0,
      best_streak INTEGER NOT NULL DEFAULT 0,
      last_quiz_date TEXT,
      bonus_points INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS fantasy_teams (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      match_id TEXT NOT NULL,
      cycle INTEGER NOT NULL DEFAULT 1,
      players_json TEXT NOT NULL,
      captain TEXT NOT NULL,
      vice_captain TEXT NOT NULL,
      total_credits REAL NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(user_id, match_id, cycle)
    );

    CREATE TABLE IF NOT EXISTS reward_redemptions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      reward_id TEXT NOT NULL,
      reward_name TEXT NOT NULL,
      cost INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS analytics_events (
      id TEXT PRIMARY KEY,
      event_name TEXT NOT NULL,
      variant TEXT,
      meta_json TEXT,
      created_at TEXT NOT NULL
    );
  `);

  const ensureColumn = (table: string, col: string, def: string) => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === col)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def};`);
    }
  };
  ensureColumn('users', 'muted_until', 'TEXT');
  ensureColumn('matches', 'last_reset_seq', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('matches', 'slow_mode_sec', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('balls', 'cycle', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('predictions', 'cycle', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('chat_messages', 'is_pinned', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('polls', 'sponsor_name', 'TEXT');
}

function seedDefaults(db: DatabaseSync): void {
  const now = new Date().toISOString();

  const demoMatch = db.prepare('SELECT id FROM matches WHERE id = ?').get('demo');
  if (!demoMatch) {
    db.prepare(`
      INSERT INTO matches (id, title, team_a, team_b, status, current_innings, max_overs, cycle, last_seq, last_reset_seq, slow_mode_sec, created_at)
      VALUES (?, ?, ?, ?, 'live', 1, 5, 1, 0, 0, 0, ?)
    `).run('demo', 'IND vs AUS · T5 Live Clash', 'IND', 'AUS', now);
  }

  // Seed KrikBot opponent for Beat-the-Bot predictions leaderboard
  const botId = 'krikbot-ai';
  const existingBot = db.prepare('SELECT id FROM users WHERE id = ?').get(botId);
  if (!existingBot) {
    const botHash = bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), 6);
    db.prepare(`
      INSERT INTO users (id, email, password_hash, name, role, created_at)
      VALUES (?, ?, ?, ?, 'fan', ?)
    `).run(botId, 'bot@krikbuzz.internal', botHash, 'KrikBot AI', now);
  }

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
