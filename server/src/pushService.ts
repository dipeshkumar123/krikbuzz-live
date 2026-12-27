import { createRequire } from 'node:module';
import type webpushTypes from 'web-push';
import type { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import { config } from './config.js';

const require = createRequire(import.meta.url);
const webpush = require('web-push') as typeof webpushTypes;

let initialized = false;
let publicKeyCache = '';

export function ensureVapidKeys(db: DatabaseSync): string {
  if (initialized && publicKeyCache) return publicKeyCache;

  let pub = config.vapidPublicKey;
  let priv = config.vapidPrivateKey;

  if (!pub || !priv) {
    const rowPub = db.prepare("SELECT value FROM app_settings WHERE key = 'vapid_public_key'").get() as
      | { value: string }
      | undefined;
    const rowPriv = db.prepare("SELECT value FROM app_settings WHERE key = 'vapid_private_key'").get() as
      | { value: string }
      | undefined;

    if (rowPub && rowPriv) {
      pub = rowPub.value;
      priv = rowPriv.value;
    } else {
      const keys = webpush.generateVAPIDKeys();
      pub = keys.publicKey;
      priv = keys.privateKey;
      db.prepare("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('vapid_public_key', ?)").run(pub);
      db.prepare("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('vapid_private_key', ?)").run(priv);
    }
  }

  webpush.setVapidDetails(config.vapidSubject, pub, priv);
  publicKeyCache = pub;
  initialized = true;
  return pub;
}

export interface PushPrefsInput {
  endpoint: string;
  p256dh: string;
  auth: string;
  userId?: string | null;
  wickets?: boolean;
  boundaries?: boolean;
  inningsEnd?: boolean;
  matchStart?: boolean;
  followedTeam?: string | null;
}

export function savePushSubscription(db: DatabaseSync, sub: PushPrefsInput): void {
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO push_subscriptions (
      id, endpoint, p256dh, auth, user_id, wickets, boundaries, innings_end, match_start, followed_team, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(endpoint) DO UPDATE SET
      p256dh = excluded.p256dh,
      auth = excluded.auth,
      user_id = COALESCE(excluded.user_id, push_subscriptions.user_id),
      wickets = excluded.wickets,
      boundaries = excluded.boundaries,
      innings_end = excluded.innings_end,
      match_start = excluded.match_start,
      followed_team = excluded.followed_team
  `).run(
    crypto.randomUUID(),
    sub.endpoint,
    sub.p256dh,
    sub.auth,
    sub.userId || null,
    sub.wickets !== false ? 1 : 0,
    sub.boundaries ? 1 : 0,
    sub.inningsEnd !== false ? 1 : 0,
    sub.matchStart ? 1 : 0,
    sub.followedTeam || null,
    now
  );
}

export function removePushSubscription(db: DatabaseSync, endpoint: string): void {
  db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(endpoint);
}

export type PushEventKind = 'wickets' | 'boundaries' | 'innings_end' | 'match_start';

export async function dispatchPushAlert(
  db: DatabaseSync,
  kind: PushEventKind,
  teams: string[],
  payload: { title: string; body: string; url?: string }
): Promise<void> {
  if (config.nodeEnv === 'test') return;
  ensureVapidKeys(db);

  const col =
    kind === 'wickets'
      ? 'wickets'
      : kind === 'boundaries'
      ? 'boundaries'
      : kind === 'innings_end'
      ? 'innings_end'
      : 'match_start';

  const rows = db
    .prepare(`SELECT endpoint, p256dh, auth, followed_team FROM push_subscriptions WHERE ${col} = 1`)
    .all() as Array<{ endpoint: string; p256dh: string; auth: string; followed_team: string | null }>;

  if (rows.length === 0) return;

  const normalizedTeams = teams.map((t) => t.toLowerCase());
  const bodyJson = JSON.stringify({
    title: payload.title,
    body: payload.body,
    url: payload.url || '/',
  });

  await Promise.all(
    rows.map(async (r) => {
      if (r.followed_team && !normalizedTeams.includes(r.followed_team.toLowerCase())) {
        return;
      }
      try {
        await webpush.sendNotification(
          {
            endpoint: r.endpoint,
            keys: { p256dh: r.p256dh, auth: r.auth },
          },
          bodyJson
        );
      } catch (err) {
        const statusCode = (err as { statusCode?: number }).statusCode;
        if (statusCode === 404 || statusCode === 410) {
          db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(r.endpoint);
        }
      }
    })
  );
}
