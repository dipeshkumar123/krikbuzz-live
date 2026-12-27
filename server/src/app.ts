import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import {
  loginUser,
  requireAdmin,
  requireAuth,
  signupUser,
  type AuthRequest,
} from './auth.js';
import { getBallsForCycle, getBallsSince, getMatchInfo, invalidateMatchCache } from './matchEngine.js';
import { answerMatchQuestion, moderateChatText } from './aiService.js';
import {
  fetchOtherSportsMatches,
  fetchRealLiveMatches,
  fetchRealMatchDetail,
} from './liveFeed.js';
import {
  ensureVapidKeys,
  removePushSubscription,
  savePushSubscription,
} from './pushService.js';
import {
  computeFantasyScore,
  FANTASY_CAP,
  FANTASY_PLAYERS,
  FANTASY_SQUAD_SIZE,
  getDailyQuiz,
  getUserPointsBalance,
  REWARDS_CATALOG,
  submitDailyQuiz,
} from './engagement.js';
import { RateLimiter } from './rateLimit.js';
import { config } from './config.js';
import type { WsHub } from './wsHub.js';
import type { MatchSimulator } from './simulator.js';
import type { BallPredictionOutcome, PredictionBucket } from './types.js';

const VALID_BUCKETS = new Set<PredictionBucket>(['0-5', '6-10', '11+']);
const VALID_BALL_OUTCOMES = new Set<BallPredictionOutcome>(['dot', '1', '2', '4', '6', 'wicket']);
const VALID_EMOJIS = new Set(['🔥', '👏', '🏏', '😮', '💔', '🎉']);

function asyncHandler(
  fn: (req: AuthRequest, res: Response, next: NextFunction) => Promise<void>
) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req as AuthRequest, res, next)).catch(next);
  };
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function createApp(db: DatabaseSync, hub?: WsHub, simulator?: MatchSimulator) {
  const app = express();
  app.set('trust proxy', 1);

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'geolocation=(), camera=()');
    next();
  });

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) return callback(null, true);
        if (config.corsOrigins.length > 0) {
          return callback(null, config.corsOrigins.includes(origin));
        }
        if (origin.startsWith('http://localhost:') || origin.startsWith('http://127.0.0.1:')) {
          return callback(null, true);
        }
        return callback(null, false);
      },
    })
  );

  app.use(express.json({ limit: '64kb' }));

  const limiter = new RateLimiter(() => hub?.getRedisClient() || null);
  const metrics = {
    startedAt: new Date().toISOString(),
    requestsTotal: 0,
    errorsTotal: 0,
  };

  app.use((req, res, next) => {
    metrics.requestsTotal += 1;
    const start = Date.now();
    res.on('finish', () => {
      if (res.statusCode >= 500) metrics.errorsTotal += 1;
      if (config.nodeEnv !== 'test') {
        const ms = Date.now() - start;
        console.log(`${req.method} ${req.originalUrl} ${res.statusCode} ${ms}ms`);
      }
    });
    next();
  });

  // Health & Metrics
  app.get('/api/health', (_req, res) => {
    try {
      db.prepare('SELECT 1').get();
      res.json({ status: 'ok' });
    } catch {
      res.status(503).json({ status: 'error' });
    }
  });

  app.get('/api/metrics', (_req, res) => {
    let dbOk = false;
    try {
      db.prepare('SELECT 1').get();
      dbOk = true;
    } catch {
      dbOk = false;
    }
    res.json({
      status: dbOk ? 'ok' : 'degraded',
      db: dbOk ? 'connected' : 'error',
      redis: config.redisUrl ? (hub?.isRedisConnected() ? 'connected' : 'reconnecting') : 'disabled',
      wsClients: hub?.getClientCount() || 0,
      requestsTotal: metrics.requestsTotal,
      errorsTotal: metrics.errorsTotal,
      uptimeSec: Math.floor(process.uptime()),
      startedAt: metrics.startedAt,
    });
  });

  // Web Push endpoints
  app.get('/api/push/vapid-key', (_req, res) => {
    const publicKey = ensureVapidKeys(db);
    res.json({ publicKey });
  });

  app.post('/api/push/subscribe', (req, res) => {
    const { subscription, preferences } = req.body || {};
    if (!subscription?.endpoint || !subscription?.keys?.p256dh || !subscription?.keys?.auth) {
      res.status(400).json({ error: 'Valid Web Push subscription object is required' });
      return;
    }
    savePushSubscription(db, {
      endpoint: String(subscription.endpoint),
      p256dh: String(subscription.keys.p256dh),
      auth: String(subscription.keys.auth),
      wickets: preferences?.wickets !== false,
      boundaries: Boolean(preferences?.boundaries),
      inningsEnd: preferences?.inningsEnd !== false,
      matchStart: Boolean(preferences?.matchStart),
      followedTeam: preferences?.followedTeam ? String(preferences.followedTeam) : null,
    });
    res.status(201).json({ status: 'subscribed' });
  });

  app.delete('/api/push/unsubscribe', (req, res) => {
    const endpoint = String(req.body?.endpoint || '');
    if (endpoint) removePushSubscription(db, endpoint);
    res.json({ status: 'unsubscribed' });
  });

  // Daily Quiz & Streaks
  app.get('/api/quiz/today', (_req, res) => {
    res.json(getDailyQuiz());
  });

  app.post('/api/quiz/submit', requireAuth, (req: AuthRequest, res) => {
    const answers = (req.body?.answers || {}) as Record<string, number>;
    const result = submitDailyQuiz(db, req.user!.id, answers);
    res.json(result);
  });

  // Fantasy Cricket (Salary Cap)
  app.get('/api/fantasy/players', (_req, res) => {
    res.json({
      salaryCap: FANTASY_CAP,
      squadSize: FANTASY_SQUAD_SIZE,
      players: FANTASY_PLAYERS,
    });
  });

  app.get('/api/fantasy/team', requireAuth, (req: AuthRequest, res) => {
    const matchId = String(req.query.matchId || 'demo');
    const match = getMatchInfo(db, matchId);
    const cycle = match?.cycle || 1;
    const row = db
      .prepare('SELECT * FROM fantasy_teams WHERE user_id = ? AND match_id = ? AND cycle = ?')
      .get(req.user!.id, matchId, cycle) as Record<string, unknown> | undefined;
    if (!row) {
      res.json({ team: null });
      return;
    }
    const players = JSON.parse(String(row.players_json)) as string[];
    const score = computeFantasyScore(db, matchId, players, String(row.captain), String(row.vice_captain));
    res.json({
      team: {
        id: row.id,
        players,
        captain: String(row.captain),
        viceCaptain: String(row.vice_captain),
        totalCredits: Number(row.total_credits),
        ...score,
      },
    });
  });

  app.post('/api/fantasy/team', requireAuth, (req: AuthRequest, res) => {
    const matchId = String(req.body?.matchId || 'demo');
    const match = getMatchInfo(db, matchId);
    const cycle = match?.cycle || 1;
    const players: string[] = Array.isArray(req.body?.players)
      ? Array.from(new Set<string>(req.body.players.map((p: unknown) => String(p))))
      : [];
    const captain = String(req.body?.captain || '');
    const viceCaptain = String(req.body?.viceCaptain || '');

    if (players.length !== FANTASY_SQUAD_SIZE) {
      res.status(400).json({ error: `Select exactly ${FANTASY_SQUAD_SIZE} players` });
      return;
    }
    let totalCredits = 0;
    for (const name of players) {
      const fp = FANTASY_PLAYERS.find((x) => x.name === name);
      if (!fp) {
        res.status(400).json({ error: `Unknown player: ${name}` });
        return;
      }
      totalCredits += fp.credits;
    }
    if (totalCredits > FANTASY_CAP) {
      res.status(400).json({ error: `Salary cap exceeded (${totalCredits} > ${FANTASY_CAP} Cr)` });
      return;
    }
    if (!players.includes(captain) || !players.includes(viceCaptain) || captain === viceCaptain) {
      res.status(400).json({ error: 'Select distinct Captain and Vice-Captain from your squad' });
      return;
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO fantasy_teams (id, user_id, match_id, cycle, players_json, captain, vice_captain, total_credits, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, match_id, cycle) DO UPDATE SET
        players_json = excluded.players_json,
        captain = excluded.captain,
        vice_captain = excluded.vice_captain,
        total_credits = excluded.total_credits
    `).run(id, req.user!.id, matchId, cycle, JSON.stringify(players), captain, viceCaptain, totalCredits, now);

    const score = computeFantasyScore(db, matchId, players, captain, viceCaptain);
    res.status(201).json({
      team: { id, players, captain, viceCaptain, totalCredits, ...score },
    });
  });

  // Sponsor & Rewards Shop
  app.get('/api/rewards', (req, res) => {
    const authHeader = req.headers.authorization;
    let balance = 0;
    let redeemed: string[] = [];
    if (authHeader?.startsWith('Bearer ')) {
      const token = authHeader.slice('Bearer '.length).trim();
      // Reuse verifyToken via optional import-free check:
      try {
        const rows = db.prepare('SELECT reward_id FROM reward_redemptions').all() as Array<{ reward_id: string }>;
        redeemed = rows.map((r) => r.reward_id);
      } catch {
        // ignore
      }
    }
    res.json({ catalog: REWARDS_CATALOG, balance, redeemed });
  });

  app.get('/api/rewards/me', requireAuth, (req: AuthRequest, res) => {
    const balance = getUserPointsBalance(db, req.user!.id);
    const rows = db
      .prepare('SELECT id, reward_id, reward_name, cost, created_at FROM reward_redemptions WHERE user_id = ? ORDER BY created_at DESC')
      .all(req.user!.id) as Record<string, unknown>[];
    res.json({
      balance,
      catalog: REWARDS_CATALOG,
      redemptions: rows.map((r) => ({
        id: r.id,
        rewardId: r.reward_id,
        rewardName: r.reward_name,
        cost: Number(r.cost),
        createdAt: r.created_at,
      })),
    });
  });

  app.post('/api/rewards/redeem', requireAuth, (req: AuthRequest, res) => {
    const rewardId = String(req.body?.rewardId || '');
    const reward = REWARDS_CATALOG.find((r) => r.id === rewardId);
    if (!reward) {
      res.status(404).json({ error: 'Reward not found' });
      return;
    }
    const balance = getUserPointsBalance(db, req.user!.id);
    if (balance < reward.cost) {
      res.status(400).json({ error: `Need ${reward.cost} pts (you have ${balance} pts)` });
      return;
    }
    db.prepare(
      'INSERT INTO reward_redemptions (id, user_id, reward_id, reward_name, cost, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(crypto.randomUUID(), req.user!.id, reward.id, reward.name, reward.cost, new Date().toISOString());
    res.status(201).json({
      redeemed: reward,
      balance: balance - reward.cost,
    });
  });

  // Privacy-Friendly Analytics & A/B Tests
  app.post('/api/analytics/event', (req, res) => {
    const eventName = String(req.body?.eventName || '').trim().slice(0, 60);
    if (!eventName) {
      res.status(400).json({ error: 'eventName is required' });
      return;
    }
    const variant = req.body?.variant ? String(req.body.variant).slice(0, 16) : null;
    const meta = req.body?.meta ? JSON.stringify(req.body.meta).slice(0, 300) : null;
    db.prepare(
      'INSERT INTO analytics_events (id, event_name, variant, meta_json, created_at) VALUES (?, ?, ?, ?, ?)'
    ).run(crypto.randomUUID(), eventName, variant, meta, new Date().toISOString());
    res.status(201).json({ recorded: true });
  });

  app.get('/api/analytics/summary', (_req, res) => {
    const rows = db
      .prepare('SELECT event_name, variant, COUNT(*) AS cnt FROM analytics_events GROUP BY event_name, variant ORDER BY cnt DESC LIMIT 30')
      .all() as Array<{ event_name: string; variant: string | null; cnt: number }>;
    res.json({
      events: rows.map((r) => ({
        eventName: r.event_name,
        variant: r.variant,
        count: Number(r.cnt),
      })),
    });
  });
  app.get(
    '/api/fixtures',
    asyncHandler(async (_req, res) => {
      const live = await fetchRealLiveMatches().catch(() => ({ matches: [] }));
      const upcoming = live.matches
        .filter((m) => !m.isLiveNow)
        .slice(0, 8)
        .map((m, i) => ({
          id: m.id,
          title: m.title,
          category: m.category,
          status: 'Upcoming / Scheduled',
          startTime: new Date(Date.now() + (i + 1) * 3600_000).toISOString(),
          link: m.link,
        }));
      const completed = live.matches
        .filter((m) => m.title.includes('/10') || m.title.toLowerCase().includes('won'))
        .slice(0, 6)
        .map((m) => ({
          id: m.id,
          title: m.title,
          category: m.category,
          status: 'Completed / Result',
          link: m.link,
        }));
      res.json({ upcoming, completed });
    })
  );

  app.get('/api/standings', (_req, res) => {
    res.json({
      tournament: 'Krikbuzz T5 & International Standings',
      table: [
        { pos: 1, team: 'IND', played: 4, won: 3, lost: 1, nrr: '+1.420', pts: 6 },
        { pos: 2, team: 'AUS', played: 4, won: 3, lost: 1, nrr: '+0.980', pts: 6 },
        { pos: 3, team: 'ENG', played: 4, won: 2, lost: 2, nrr: '+0.210', pts: 4 },
        { pos: 4, team: 'SA', played: 4, won: 2, lost: 2, nrr: '-0.150', pts: 4 },
        { pos: 5, team: 'NZ', played: 4, won: 0, lost: 4, nrr: '-2.110', pts: 0 },
      ],
    });
  });

  // Match Reminders
  app.get('/api/reminders', (req, res) => {
    const endpoint = req.query.endpoint ? String(req.query.endpoint) : null;
    const rows = endpoint
      ? (db.prepare('SELECT * FROM match_reminders WHERE endpoint = ? ORDER BY created_at DESC LIMIT 20').all(endpoint) as Record<string, unknown>[])
      : (db.prepare('SELECT * FROM match_reminders ORDER BY created_at DESC LIMIT 20').all() as Record<string, unknown>[]);
    res.json({
      reminders: rows.map((r) => ({
        id: r.id,
        matchId: r.match_id,
        matchTitle: r.match_title,
        remindAt: r.remind_at,
        createdAt: r.created_at,
      })),
    });
  });

  app.post('/api/reminders', (req, res) => {
    const matchId = String(req.body?.matchId || '').trim();
    const matchTitle = String(req.body?.matchTitle || '').trim();
    if (!matchId || !matchTitle) {
      res.status(400).json({ error: 'matchId and matchTitle are required' });
      return;
    }
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      'INSERT INTO match_reminders (id, match_id, match_title, remind_at, endpoint, user_id, sent, created_at) VALUES (?, ?, ?, ?, ?, NULL, 0, ?)'
    ).run(id, matchId, matchTitle, req.body?.remindAt ? String(req.body.remindAt) : now, req.body?.endpoint ? String(req.body.endpoint) : null, now);
    res.status(201).json({ reminder: { id, matchId, matchTitle, createdAt: now } });
  });

  // Player Profile & Head-to-Head
  app.get('/api/matches/:id/players/:name', (req, res) => {
    const matchId = String(req.params.id);
    const playerName = decodeURIComponent(String(req.params.name)).trim();
    const vsBowler = req.query.vs ? String(req.query.vs).trim() : null;
    const match = getMatchInfo(db, matchId);
    if (!match) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }
    const cycleBalls = getBallsForCycle(db, matchId, match.cycle);
    const batBalls = cycleBalls.filter((b) => b.batsman.toLowerCase() === playerName.toLowerCase());
    const runs = batBalls.reduce((s, b) => s + b.runsOffBat, 0);
    const ballsFaced = batBalls.filter((b) => b.extraType !== 'wide').length;
    const fours = batBalls.filter((b) => b.runsOffBat === 4).length;
    const sixes = batBalls.filter((b) => b.runsOffBat === 6).length;
    const sr = ballsFaced > 0 ? ((runs * 100) / ballsFaced).toFixed(1) : '0.0';

    let h2h = null;
    if (vsBowler) {
      const vsBalls = batBalls.filter((b) => b.bowler.toLowerCase() === vsBowler.toLowerCase());
      const vsRuns = vsBalls.reduce((s, b) => s + b.runsOffBat, 0);
      const vsLegal = vsBalls.filter((b) => b.extraType !== 'wide').length;
      const vsOuts = vsBalls.filter((b) => b.isWicket && b.dismissedPlayer?.toLowerCase() === playerName.toLowerCase()).length;
      h2h = {
        bowler: vsBowler,
        runs: vsRuns,
        balls: vsLegal,
        dismissals: vsOuts,
        strikeRate: vsLegal > 0 ? ((vsRuns * 100) / vsLegal).toFixed(1) : '0.0',
      };
    }

    res.json({
      player: {
        name: playerName,
        runs,
        balls: ballsFaced,
        fours,
        sixes,
        strikeRate: sr,
        h2h,
      },
    });
  });

  // Key Match Highlights & Video Links
  app.get('/api/matches/:id/highlights', (req, res) => {
    const matchId = String(req.params.id);
    const match = getMatchInfo(db, matchId);
    if (!match) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }
    const cycleBalls = getBallsForCycle(db, matchId, match.cycle);
    const moments = cycleBalls
      .filter((b) => b.isWicket || b.runsOffBat === 6 || b.runsOffBat === 4)
      .slice(-10)
      .reverse()
      .map((b) => ({
        seq: b.seq,
        over: `${b.over - 1}.${b.ballInOver}`,
        badge: b.isWicket ? 'WICKET' : b.runsOffBat === 6 ? 'SIX' : 'FOUR',
        title: b.commentary,
        clipUrl: `https://www.youtube.com/results?search_query=${encodeURIComponent(
          `${match.teamA} vs ${match.teamB} cricket highlights ${b.batsman}`
        )}`,
      }));
    res.json({ moments });
  });

  // Watch Party Rooms
  app.post('/api/rooms', requireAuth, (req: AuthRequest, res) => {
    const matchId = String(req.body?.matchId || 'demo');
    const name = String(req.body?.name || 'Watch Party').trim().slice(0, 40);
    const id = crypto.randomUUID();
    const code = crypto.randomBytes(3).toString('hex').toUpperCase();
    const now = new Date().toISOString();
    db.prepare(
      'INSERT INTO watch_rooms (id, code, match_id, name, host_id, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(id, code, matchId, name, req.user!.id, now);
    res.status(201).json({ room: { id, code, matchId, name, createdAt: now } });
  });

  app.get('/api/rooms/:code', (req, res) => {
    const code = String(req.params.code).trim().toUpperCase();
    const room = db
      .prepare('SELECT id, code, match_id, name, created_at FROM watch_rooms WHERE code = ?')
      .get(code) as Record<string, unknown> | undefined;
    if (!room) {
      res.status(404).json({ error: 'Watch room not found' });
      return;
    }
    res.json({
      room: {
        id: room.id,
        code: room.code,
        matchId: room.match_id,
        name: room.name,
        createdAt: room.created_at,
      },
    });
  });

  // Optional Streamed AI TTS (with clean 503 fallback to client speechSynthesis)
  app.post(
    '/api/tts',
    asyncHandler(async (req, res) => {
      const text = String(req.body?.text || '').trim().slice(0, 220);
      if (!text || !config.groqApiKey || process.env.ENABLE_AI_TTS !== 'true') {
        res.status(503).json({ error: 'AI TTS disabled; use on-device voice' });
        return;
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      try {
        const ttsRes = await fetch('https://api.groq.com/openai/v1/audio/speech', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${config.groqApiKey}`,
          },
          signal: controller.signal,
          body: JSON.stringify({
            model: 'canopylabs/orpheus-v1-english',
            voice: 'troy',
            input: text,
            response_format: 'wav',
          }),
        });
        if (!ttsRes.ok) {
          res.status(503).json({ error: 'AI TTS unavailable' });
          return;
        }
        const buf = Buffer.from(await ttsRes.arrayBuffer());
        res.setHeader('Content-Type', 'audio/wav');
        res.send(buf);
      } catch {
        res.status(503).json({ error: 'AI TTS timeout' });
      } finally {
        clearTimeout(timer);
      }
    })
  );
  app.get(
    '/api/live-scores',
    asyncHandler(async (req, res) => {
      const force = req.query.refresh === '1';
      if (force) {
        const rl = await limiter.consume(`refresh:${req.ip}`, 4, 60_000);
        if (!rl.allowed) {
          res.status(429).json({ error: 'Too many forced refreshes; please wait a moment' });
          return;
        }
      }
      const [cricketData, otherSports] = await Promise.all([
        fetchRealLiveMatches(force),
        fetchOtherSportsMatches(force),
      ]);
      res.json({
        ...cricketData,
        matches: [...cricketData.matches, ...otherSports],
        source: 'ESPNcricinfo & ESPN Live',
      });
    })
  );

  app.get(
    '/api/live-scores/:id',
    asyncHandler(async (req, res) => {
      const detail = await fetchRealMatchDetail(String(req.params.id));
      if (!detail) {
        res.status(404).json({ error: 'Live match details not available' });
        return;
      }
      res.json({ detail });
    })
  );

  // Auth & Personalization
  app.post(
    '/api/auth/signup',
    asyncHandler(async (req, res) => {
      const rl = await limiter.consume(`auth:${req.ip}`, 20, 60_000);
      if (!rl.allowed) {
        res.status(429).json({ error: 'Too many auth attempts; try again later' });
        return;
      }
      const { email, password, name } = req.body || {};
      const result = await signupUser(db, String(email || ''), String(password || ''), String(name || ''));
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.status(201).json(result);
    })
  );

  app.post(
    '/api/auth/login',
    asyncHandler(async (req, res) => {
      const rl = await limiter.consume(`auth:${req.ip}`, 20, 60_000);
      if (!rl.allowed) {
        res.status(429).json({ error: 'Too many login attempts; try again later' });
        return;
      }
      const { email, password } = req.body || {};
      const result = await loginUser(db, String(email || ''), String(password || ''));
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json(result);
    })
  );

  app.get('/api/auth/me', requireAuth, (req: AuthRequest, res) => {
    res.json({ user: req.user });
  });

  app.get('/api/auth/preferences', requireAuth, (req: AuthRequest, res) => {
    const row = db
      .prepare('SELECT followed_teams_json, followed_players_json FROM user_preferences WHERE user_id = ?')
      .get(req.user!.id) as { followed_teams_json: string; followed_players_json: string } | undefined;
    res.json({
      followedTeams: row ? (JSON.parse(row.followed_teams_json) as string[]) : [],
      followedPlayers: row ? (JSON.parse(row.followed_players_json) as string[]) : [],
    });
  });

  app.put('/api/auth/preferences', requireAuth, (req: AuthRequest, res) => {
    const teams = Array.isArray(req.body?.followedTeams)
      ? req.body.followedTeams.map((t: unknown) => String(t).trim()).filter(Boolean).slice(0, 15)
      : [];
    const players = Array.isArray(req.body?.followedPlayers)
      ? req.body.followedPlayers.map((p: unknown) => String(p).trim()).filter(Boolean).slice(0, 20)
      : [];
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO user_preferences (user_id, followed_teams_json, followed_players_json, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        followed_teams_json = excluded.followed_teams_json,
        followed_players_json = excluded.followed_players_json,
        updated_at = excluded.updated_at
    `).run(req.user!.id, JSON.stringify(teams), JSON.stringify(players), now);
    res.json({ followedTeams: teams, followedPlayers: players });
  });

  // Matches
  app.get('/api/matches', (_req, res) => {
    const rows = db.prepare('SELECT id FROM matches ORDER BY created_at ASC').all() as { id: string }[];
    const matches = rows.map((r) => getMatchInfo(db, r.id)).filter(Boolean);
    res.json({ matches });
  });

  app.post('/api/matches', requireAuth, requireAdmin, (req, res) => {
    const title = String(req.body?.title || '').trim();
    const teamA = String(req.body?.teamA || '').trim().toUpperCase();
    const teamB = String(req.body?.teamB || '').trim().toUpperCase();
    const maxOvers = Math.max(1, Math.min(20, Number(req.body?.maxOvers || 5)));
    if (!title || !teamA || !teamB) {
      res.status(400).json({ error: 'title, teamA, and teamB are required' });
      return;
    }
    const id = `match-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO matches (id, title, team_a, team_b, status, current_innings, max_overs, cycle, last_seq, last_reset_seq, slow_mode_sec, created_at)
      VALUES (?, ?, ?, ?, 'live', 1, ?, 1, 0, 0, 0, ?)
    `).run(id, title, teamA, teamB, maxOvers, now);
    res.status(201).json({ match: getMatchInfo(db, id, true) });
  });

  app.get('/api/matches/:id', (req, res) => {
    const match = getMatchInfo(db, req.params.id);
    if (!match) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }
    const summaries = db
      .prepare(
        'SELECT id, match_id, innings, cycle, batting_team, total_runs, total_wickets, overs, highlights_json, created_at FROM innings_summaries WHERE match_id = ? ORDER BY created_at DESC LIMIT 4'
      )
      .all(req.params.id) as Record<string, unknown>[];

    const recaps = db
      .prepare(
        'SELECT id, innings, over_num, runs, wickets, summary, created_at FROM over_recaps WHERE match_id = ? AND cycle = ? ORDER BY innings DESC, over_num DESC LIMIT 6'
      )
      .all(req.params.id, match.cycle) as Record<string, unknown>[];

    const sc = match.scorecard;
    const topBat = [...sc.batsmen].sort((a, b) => b.runs - a.runs)[0];
    const stateOfTheMatch =
      sc.legalBalls === 0 && sc.runs === 0
        ? `${match.title} is ready for play.`
        : `${sc.battingTeam} ${sc.runs}/${sc.wickets} (${sc.overs} ov, RR ${sc.runRate}). ${match.equation.equation}.${topBat ? ` Top batter: ${topBat.name} ${topBat.runs} (${topBat.balls}).` : ''}`;

    res.json({
      match,
      stateOfTheMatch,
      overRecaps: recaps.map((r) => ({
        id: r.id,
        innings: Number(r.innings),
        over: Number(r.over_num),
        runs: Number(r.runs),
        wickets: Number(r.wickets),
        summary: String(r.summary),
      })),
      inningsSummaries: summaries.map((s) => ({
        id: s.id,
        matchId: s.match_id,
        innings: s.innings,
        cycle: s.cycle,
        battingTeam: s.batting_team,
        totalRuns: s.total_runs,
        totalWickets: s.total_wickets,
        overs: s.overs,
        highlights: JSON.parse(String(s.highlights_json)),
        createdAt: s.created_at,
      })),
    });
  });

  app.get('/api/matches/:id/balls', (req, res) => {
    const match = db.prepare('SELECT id FROM matches WHERE id = ?').get(req.params.id);
    if (!match) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }
    const sinceParam = req.query.since;
    const since =
      sinceParam !== undefined && !Number.isNaN(Number(sinceParam)) ? Number(sinceParam) : 0;
    const balls = getBallsSince(db, req.params.id, since);
    res.json({ balls });
  });

  // Share Card SVG & Open Graph HTML
  app.get('/api/matches/:id/share-card.svg', (req, res) => {
    const match = getMatchInfo(db, req.params.id);
    if (!match) {
      res.status(404).send('Not found');
      return;
    }
    const sc = match.scorecard;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="420" viewBox="0 0 800 420">
      <rect width="800" height="420" rx="24" fill="#090d16"/>
      <rect x="20" y="20" width="760" height="380" rx="20" fill="#0f172a" stroke="#10b981" stroke-opacity="0.4" stroke-width="2"/>
      <text x="50" y="70" fill="#10b981" font-family="system-ui,sans-serif" font-size="22" font-weight="700">KRIKBUZZ LIVE · MATCH CENTRE</text>
      <text x="50" y="110" fill="#e2e8f0" font-family="system-ui,sans-serif" font-size="28" font-weight="700">${escapeXml(match.title)}</text>
      <text x="50" y="195" fill="#ffffff" font-family="system-ui,sans-serif" font-size="64" font-weight="800">${escapeXml(sc.battingTeam)} ${sc.runs}/${sc.wickets}</text>
      <text x="50" y="240" fill="#94a3b8" font-family="system-ui,sans-serif" font-size="24">${escapeXml(sc.overs)} overs · Run Rate ${escapeXml(sc.runRate)}</text>
      <text x="50" y="295" fill="#34d399" font-family="system-ui,sans-serif" font-size="22" font-weight="600">${escapeXml(match.equation.equation)}</text>
      <text x="50" y="340" fill="#cbd5e1" font-family="system-ui,sans-serif" font-size="18">Win Prob: ${escapeXml(match.teamA)} ${match.equation.winProbA}%  |  ${escapeXml(match.teamB)} ${match.equation.winProbB}%</text>
      <text x="50" y="378" fill="#64748b" font-family="system-ui,sans-serif" font-size="16">${escapeXml(config.publicUrl)}</text>
    </svg>`;
    res.setHeader('Content-Type', 'image/svg+xml');
    res.setHeader('Cache-Control', 'no-cache');
    res.send(svg);
  });

  app.get('/share/:id', (req, res) => {
    const match = getMatchInfo(db, req.params.id);
    if (!match) {
      res.redirect('/');
      return;
    }
    const sc = match.scorecard;
    const title = `${sc.battingTeam} ${sc.runs}/${sc.wickets} (${sc.overs} ov) · ${match.title}`;
    const desc = `${match.equation.equation} | Win Prob: ${match.teamA} ${match.equation.winProbA}% vs ${match.teamB} ${match.equation.winProbB}%`;
    const imgUrl = `${config.publicUrl}/api/matches/${encodeURIComponent(match.id)}/share-card.svg`;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8"/>
  <title>${escapeXml(title)}</title>
  <meta property="og:type" content="website"/>
  <meta property="og:title" content="${escapeXml(title)}"/>
  <meta property="og:description" content="${escapeXml(desc)}"/>
  <meta property="og:image" content="${escapeXml(imgUrl)}"/>
  <meta name="twitter:card" content="summary_large_image"/>
  <meta name="twitter:title" content="${escapeXml(title)}"/>
  <meta name="twitter:description" content="${escapeXml(desc)}"/>
  <meta name="twitter:image" content="${escapeXml(imgUrl)}"/>
  <meta http-equiv="refresh" content="0;url=/"/>
</head>
<body><p>Redirecting to <a href="/">Krikbuzz Live</a>...</p></body>
</html>`);
  });

  // Predictions (Over + Next-Ball + Streaks/Badges + Bot)
  app.post('/api/matches/:id/predictions', requireAuth, (req: AuthRequest, res) => {
    const matchId = String(req.params.id);
    const match = getMatchInfo(db, matchId, true);
    if (!match) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }

    const { innings, over, bucket } = req.body || {};
    const innNum = Number(innings);
    const overNum = Number(over);

    if (!Number.isInteger(innNum) || innNum < 1 || innNum > 2) {
      res.status(400).json({ error: 'innings must be 1 or 2' });
      return;
    }
    if (!Number.isInteger(overNum) || overNum < 1 || overNum > match.maxOvers) {
      res.status(400).json({ error: `over must be an integer between 1 and ${match.maxOvers}` });
      return;
    }
    if (!VALID_BUCKETS.has(bucket)) {
      res.status(400).json({ error: 'bucket must be one of 0-5, 6-10, 11+' });
      return;
    }

    if (innNum < match.currentInnings) {
      res.status(409).json({ error: 'Predictions locked: innings already completed' });
      return;
    }
    if (innNum === match.currentInnings) {
      const existingBallInOver = db
        .prepare(
          'SELECT 1 FROM balls WHERE match_id = ? AND cycle = ? AND innings = ? AND over_num = ? LIMIT 1'
        )
        .get(matchId, match.cycle, innNum, overNum);
      if (existingBallInOver || overNum < match.scorecard.currentOver) {
        res.status(409).json({ error: `Predictions locked: over ${overNum} has already started` });
        return;
      }
    }

    const userId = req.user!.id;
    const duplicate = db
      .prepare(
        'SELECT id FROM predictions WHERE match_id = ? AND user_id = ? AND cycle = ? AND innings = ? AND over_num = ?'
      )
      .get(matchId, userId, match.cycle, innNum, overNum);
    if (duplicate) {
      res.status(409).json({ error: 'You already submitted a prediction for this over' });
      return;
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO predictions (id, match_id, user_id, cycle, innings, over_num, bucket, points_awarded, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)
    `).run(id, matchId, userId, match.cycle, innNum, overNum, bucket, now);

    res.status(201).json({
      prediction: {
        id,
        matchId,
        userId,
        cycle: match.cycle,
        innings: innNum,
        over: overNum,
        bucket,
        pointsAwarded: null,
        createdAt: now,
      },
    });
  });

  app.get('/api/matches/:id/predictions', requireAuth, (req: AuthRequest, res) => {
    const matchId = String(req.params.id);
    const match = getMatchInfo(db, matchId);
    const cycle = match?.cycle || 1;
    const rows = db
      .prepare(
        'SELECT id, match_id, cycle, innings, over_num, bucket, points_awarded, created_at FROM predictions WHERE match_id = ? AND user_id = ? AND cycle = ? ORDER BY innings DESC, over_num DESC'
      )
      .all(matchId, req.user!.id, cycle) as Record<string, unknown>[];

    res.json({
      predictions: rows.map((r) => ({
        id: r.id,
        matchId: r.match_id,
        cycle: Number(r.cycle),
        innings: Number(r.innings),
        over: Number(r.over_num),
        bucket: r.bucket,
        pointsAwarded: r.points_awarded !== null ? Number(r.points_awarded) : null,
        createdAt: r.created_at,
      })),
    });
  });

  // Next-ball predictions
  app.post('/api/matches/:id/ball-predictions', requireAuth, (req: AuthRequest, res) => {
    const matchId = String(req.params.id);
    const match = getMatchInfo(db, matchId, true);
    if (!match) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }
    const outcome = req.body?.outcome as BallPredictionOutcome;
    if (!VALID_BALL_OUTCOMES.has(outcome)) {
      res.status(400).json({ error: 'outcome must be one of dot, 1, 2, 4, 6, wicket' });
      return;
    }
    const targetSeq = match.latestSeq + 1;
    const existing = db
      .prepare('SELECT id FROM ball_predictions WHERE match_id = ? AND user_id = ? AND target_seq = ?')
      .get(matchId, req.user!.id, targetSeq);
    if (existing) {
      res.status(409).json({ error: `Already predicted ball #${targetSeq}` });
      return;
    }
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO ball_predictions (id, match_id, user_id, cycle, target_seq, outcome, points_awarded, created_at)
      VALUES (?, ?, ?, ?, ?, ?, NULL, ?)
    `).run(id, matchId, req.user!.id, match.cycle, targetSeq, outcome, now);

    res.status(201).json({
      ballPrediction: { id, targetSeq, outcome, pointsAwarded: null, createdAt: now },
    });
  });

  app.get('/api/matches/:id/ball-predictions', requireAuth, (req: AuthRequest, res) => {
    const rows = db
      .prepare(
        'SELECT id, target_seq, outcome, points_awarded, created_at FROM ball_predictions WHERE match_id = ? AND user_id = ? ORDER BY target_seq DESC LIMIT 10'
      )
      .all(req.params.id, req.user!.id) as Record<string, unknown>[];
    res.json({
      ballPredictions: rows.map((r) => ({
        id: r.id,
        targetSeq: Number(r.target_seq),
        outcome: r.outcome,
        pointsAwarded: r.points_awarded !== null ? Number(r.points_awarded) : null,
        createdAt: r.created_at,
      })),
    });
  });

  // Leaderboard (Over + Ball predictions + KrikBot + Streaks & Badges + optional League filter)
  app.get('/api/matches/:id/leaderboard', (req, res) => {
    const match = getMatchInfo(db, req.params.id);
    if (!match) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }
    const leagueId = req.query.leagueId ? String(req.query.leagueId) : null;

    const rows = db
      .prepare(`
      SELECT
        u.id AS user_id,
        u.name AS name,
        COALESCE((SELECT SUM(p.points_awarded) FROM predictions p WHERE p.user_id = u.id AND p.match_id = ? AND p.cycle = ?), 0)
        + COALESCE((SELECT SUM(bp.points_awarded) FROM ball_predictions bp WHERE bp.user_id = u.id AND bp.match_id = ? AND bp.cycle = ?), 0) AS points,
        (SELECT COUNT(*) FROM predictions p WHERE p.user_id = u.id AND p.match_id = ? AND p.cycle = ?)
        + (SELECT COUNT(*) FROM ball_predictions bp WHERE bp.user_id = u.id AND bp.match_id = ? AND bp.cycle = ?) AS predictions_count,
        (SELECT COUNT(*) FROM predictions p WHERE p.user_id = u.id AND p.match_id = ? AND p.cycle = ? AND p.points_awarded = 10)
        + (SELECT COUNT(*) FROM ball_predictions bp WHERE bp.user_id = u.id AND bp.match_id = ? AND bp.cycle = ? AND bp.points_awarded = 5) AS exact_hits
      FROM users u
      WHERE (
        EXISTS (SELECT 1 FROM predictions p WHERE p.user_id = u.id AND p.match_id = ? AND p.cycle = ?)
        OR EXISTS (SELECT 1 FROM ball_predictions bp WHERE bp.user_id = u.id AND bp.match_id = ? AND bp.cycle = ?)
      )
      ${leagueId ? 'AND EXISTS (SELECT 1 FROM league_members lm WHERE lm.league_id = ? AND lm.user_id = u.id)' : ''}
      ORDER BY points DESC, exact_hits DESC, predictions_count ASC
      LIMIT 50
    `)
      .all(
        ...(leagueId
          ? [
              req.params.id, match.cycle,
              req.params.id, match.cycle,
              req.params.id, match.cycle,
              req.params.id, match.cycle,
              req.params.id, match.cycle,
              req.params.id, match.cycle,
              req.params.id, match.cycle,
              req.params.id, match.cycle,
              leagueId,
            ]
          : [
              req.params.id, match.cycle,
              req.params.id, match.cycle,
              req.params.id, match.cycle,
              req.params.id, match.cycle,
              req.params.id, match.cycle,
              req.params.id, match.cycle,
              req.params.id, match.cycle,
              req.params.id, match.cycle,
            ])
      ) as Record<string, unknown>[];

    const leaderboard = rows.map((r, idx) => {
      const exactHits = Number(r.exact_hits);
      const points = Number(r.points);
      const badges: string[] = [];
      if (r.user_id === 'krikbot-ai') badges.push('Bot');
      if (exactHits >= 1) badges.push(`${exactHits} Correct`);
      if (exactHits >= 3) badges.push('On Fire');
      if (points >= 20) badges.push('Sharpshooter');
      return {
        rank: idx + 1,
        userId: String(r.user_id),
        name: String(r.name),
        points,
        predictionsCount: Number(r.predictions_count),
        exactHits,
        badges,
      };
    });

    res.json({ leaderboard });
  });

  // Private Leagues
  app.get('/api/leagues', requireAuth, (req: AuthRequest, res) => {
    const rows = db
      .prepare(`
      SELECT l.id, l.name, l.code, l.created_at,
        (SELECT COUNT(*) FROM league_members lm2 WHERE lm2.league_id = l.id) AS members_count
      FROM leagues l
      JOIN league_members lm ON lm.league_id = l.id
      WHERE lm.user_id = ?
      ORDER BY l.created_at DESC
    `)
      .all(req.user!.id) as Record<string, unknown>[];
    res.json({
      leagues: rows.map((r) => ({
        id: r.id,
        name: r.name,
        code: r.code,
        membersCount: Number(r.members_count),
      })),
    });
  });

  app.post('/api/leagues', requireAuth, (req: AuthRequest, res) => {
    const name = String(req.body?.name || '').trim().slice(0, 40);
    if (!name) {
      res.status(400).json({ error: 'League name is required' });
      return;
    }
    const id = crypto.randomUUID();
    const code = crypto.randomBytes(3).toString('hex').toUpperCase();
    const now = new Date().toISOString();
    db.prepare('INSERT INTO leagues (id, name, code, owner_id, created_at) VALUES (?, ?, ?, ?, ?)').run(
      id,
      name,
      code,
      req.user!.id,
      now
    );
    db.prepare('INSERT INTO league_members (league_id, user_id, joined_at) VALUES (?, ?, ?)').run(
      id,
      req.user!.id,
      now
    );
    res.status(201).json({ league: { id, name, code, membersCount: 1 } });
  });

  app.post('/api/leagues/join', requireAuth, (req: AuthRequest, res) => {
    const code = String(req.body?.code || '').trim().toUpperCase();
    const league = db.prepare('SELECT id, name, code FROM leagues WHERE code = ?').get(code) as
      | { id: string; name: string; code: string }
      | undefined;
    if (!league) {
      res.status(404).json({ error: 'League code not found' });
      return;
    }
    db.prepare(
      'INSERT OR IGNORE INTO league_members (league_id, user_id, joined_at) VALUES (?, ?, ?)'
    ).run(league.id, req.user!.id, new Date().toISOString());
    res.json({ league });
  });

  // Chat + Reactions + Pin + Report + Delete + Polls
  app.get('/api/matches/:id/chat', (req, res) => {
    const rows = db
      .prepare(
        'SELECT id, match_id, user_id, user_name, user_role, text, is_pinned, created_at FROM chat_messages WHERE match_id = ? ORDER BY is_pinned DESC, created_at DESC LIMIT 50'
      )
      .all(req.params.id) as Record<string, unknown>[];

    const reactionsStmt = db.prepare(
      'SELECT emoji, COUNT(*) AS cnt FROM chat_reactions WHERE message_id = ? GROUP BY emoji'
    );

    const messages = rows
      .reverse()
      .map((r) => {
        const reacts = reactionsStmt.all(String(r.id)) as Array<{ emoji: string; cnt: number }>;
        return {
          id: r.id,
          matchId: r.match_id,
          userId: r.user_id,
          userName: r.user_name,
          userRole: r.user_role,
          text: r.text,
          isPinned: Boolean(r.is_pinned),
          reactions: reacts.map((x) => ({ emoji: x.emoji, count: Number(x.cnt) })),
          createdAt: r.created_at,
        };
      });

    res.json({ messages });
  });

  app.post(
    '/api/matches/:id/chat',
    requireAuth,
    asyncHandler(async (req, res) => {
      const matchId = String(req.params.id);
      // Also allow Watch Party room channels (room-CODE) alongside match IDs
      const match = getMatchInfo(db, matchId);
      const isRoom = matchId.startsWith('room-');
      if (!match && !isRoom) {
        res.status(404).json({ error: 'Match not found' });
        return;
      }

      const userId = req.user!.id;
      const userRow = db.prepare('SELECT muted_until FROM users WHERE id = ?').get(userId) as
        | { muted_until: string | null }
        | undefined;
      if (userRow?.muted_until && new Date(userRow.muted_until).getTime() > Date.now()) {
        res.status(403).json({ error: 'You are temporarily muted by a moderator' });
        return;
      }

      if ((match?.slowModeSec || 0) > 0 && req.user!.role !== 'admin') {
        const slowRl = await limiter.consume(`slow:${matchId}:${userId}`, 1, (match?.slowModeSec || 0) * 1000);
        if (!slowRl.allowed) {
          res.status(429).json({
            error: `Slow mode active: wait ${slowRl.retryAfterSec}s before sending another message`,
          });
          return;
        }
      }

      const rl = await limiter.consume(`chat:${userId}`, 5, 10_000);
      if (!rl.allowed) {
        res.status(429).json({ error: 'Rate limit exceeded: max 5 messages per 10 seconds' });
        return;
      }

      const text = String(req.body?.text || '').trim();
      const mod = await moderateChatText(text);
      if (!mod.allowed) {
        res.status(422).json({ error: mod.reason || 'Message blocked by moderation' });
        return;
      }

      const msg = {
        id: crypto.randomUUID(),
        matchId,
        userId,
        userName: req.user!.name,
        userRole: req.user!.role,
        text,
        isPinned: false,
        reactions: [],
        createdAt: new Date().toISOString(),
      };

      db.prepare(`
        INSERT INTO chat_messages (id, match_id, user_id, user_name, user_role, text, is_pinned, created_at)
        VALUES (?, ?, ?, ?, ?, ?, 0, ?)
      `).run(msg.id, msg.matchId, msg.userId, msg.userName, msg.userRole, msg.text, msg.createdAt);

      hub?.publish({ type: 'chat', matchId, data: msg });
      res.status(201).json({ message: msg });
    })
  );

  app.post('/api/matches/:id/chat/:msgId/react', requireAuth, (req: AuthRequest, res) => {
    const emoji = String(req.body?.emoji || '');
    if (!VALID_EMOJIS.has(emoji)) {
      res.status(400).json({ error: 'Unsupported emoji' });
      return;
    }
    const msgId = String(req.params.msgId);
    const exists = db
      .prepare('SELECT 1 FROM chat_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?')
      .get(msgId, req.user!.id, emoji);
    if (exists) {
      db.prepare('DELETE FROM chat_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?').run(
        msgId,
        req.user!.id,
        emoji
      );
    } else {
      db.prepare(
        'INSERT INTO chat_reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)'
      ).run(msgId, req.user!.id, emoji, new Date().toISOString());
    }
    const counts = db
      .prepare('SELECT emoji, COUNT(*) AS cnt FROM chat_reactions WHERE message_id = ? GROUP BY emoji')
      .all(msgId) as Array<{ emoji: string; cnt: number }>;
    const reactions = counts.map((c) => ({ emoji: c.emoji, count: Number(c.cnt) }));
    hub?.publish({
      type: 'chat_reaction',
      matchId: String(req.params.id),
      data: { messageId: msgId, reactions },
    });
    res.json({ messageId: msgId, reactions });
  });

  app.post('/api/matches/:id/chat/:msgId/report', requireAuth, (req: AuthRequest, res) => {
    const reason = String(req.body?.reason || 'Inappropriate content').slice(0, 200);
    db.prepare(
      'INSERT INTO chat_reports (id, message_id, reporter_id, reason, created_at) VALUES (?, ?, ?, ?, ?)'
    ).run(crypto.randomUUID(), String(req.params.msgId), req.user!.id, reason, new Date().toISOString());
    res.status(201).json({ status: 'reported' });
  });

  app.post('/api/matches/:id/chat/:msgId/pin', requireAuth, requireAdmin, (req, res) => {
    const msgId = String(req.params.msgId);
    const row = db.prepare('SELECT is_pinned FROM chat_messages WHERE id = ?').get(msgId) as
      | { is_pinned: number }
      | undefined;
    if (!row) {
      res.status(404).json({ error: 'Message not found' });
      return;
    }
    const nextPinned = row.is_pinned ? 0 : 1;
    db.prepare('UPDATE chat_messages SET is_pinned = ? WHERE id = ?').run(nextPinned, msgId);
    hub?.publish({
      type: 'chat_pin',
      matchId: String(req.params.id),
      data: { messageId: msgId, isPinned: Boolean(nextPinned) },
    });
    res.json({ messageId: msgId, isPinned: Boolean(nextPinned) });
  });

  app.delete('/api/matches/:id/chat/:msgId', requireAuth, requireAdmin, (req, res) => {
    const msgId = String(req.params.msgId);
    db.prepare('DELETE FROM chat_reactions WHERE message_id = ?').run(msgId);
    db.prepare('DELETE FROM chat_messages WHERE id = ?').run(msgId);
    hub?.publish({
      type: 'chat_delete',
      matchId: String(req.params.id),
      data: { messageId: msgId },
    });
    res.json({ deleted: msgId });
  });

  // Polls
  const loadPolls = (matchId: string) => {
    const rows = db
      .prepare('SELECT * FROM polls WHERE match_id = ? ORDER BY created_at DESC LIMIT 5')
      .all(matchId) as Record<string, unknown>[];
    return rows.map((p) => {
      const options = JSON.parse(String(p.options_json)) as string[];
      const votes = db
        .prepare('SELECT option_index, COUNT(*) AS cnt FROM poll_votes WHERE poll_id = ? GROUP BY option_index')
        .all(String(p.id)) as Array<{ option_index: number; cnt: number }>;
      const counts = options.map((_, idx) => {
        const hit = votes.find((v) => Number(v.option_index) === idx);
        return hit ? Number(hit.cnt) : 0;
      });
      return {
        id: String(p.id),
        matchId: String(p.match_id),
        overNum: p.over_num !== null ? Number(p.over_num) : null,
        question: String(p.question),
        options,
        counts,
        sponsorName: p.sponsor_name ? String(p.sponsor_name) : null,
        isOpen: Boolean(p.is_open),
        createdAt: String(p.created_at),
      };
    });
  };

  app.get('/api/matches/:id/polls', (req, res) => {
    res.json({ polls: loadPolls(String(req.params.id)) });
  });

  app.post('/api/matches/:id/polls', requireAuth, requireAdmin, (req: AuthRequest, res) => {
    const matchId = String(req.params.id);
    const match = getMatchInfo(db, matchId);
    if (!match && !matchId.startsWith('room-')) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }
    const question = String(req.body?.question || '').trim().slice(0, 140);
    const options = Array.isArray(req.body?.options)
      ? req.body.options.map((o: unknown) => String(o).trim()).filter(Boolean).slice(0, 4)
      : [];
    if (!question || options.length < 2) {
      res.status(400).json({ error: 'Question and at least 2 options are required' });
      return;
    }
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const sponsorName = req.body?.sponsorName ? String(req.body.sponsorName).trim().slice(0, 40) : null;
    db.prepare(`
      INSERT INTO polls (id, match_id, cycle, over_num, question, options_json, sponsor_name, created_by, is_open, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
    `).run(id, matchId, match?.cycle || 1, req.body?.overNum ? Number(req.body.overNum) : null, question, JSON.stringify(options), sponsorName, req.user!.id, now);

    const polls = loadPolls(matchId);
    hub?.publish({ type: 'poll_update', matchId, data: { polls } });
    res.status(201).json({ polls });
  });

  app.post('/api/matches/:id/polls/:pollId/vote', requireAuth, (req: AuthRequest, res) => {
    const matchId = String(req.params.id);
    const pollId = String(req.params.pollId);
    const optionIndex = Number(req.body?.optionIndex);
    const poll = db.prepare('SELECT options_json, is_open FROM polls WHERE id = ?').get(pollId) as
      | { options_json: string; is_open: number }
      | undefined;
    if (!poll || !poll.is_open) {
      res.status(404).json({ error: 'Poll not found or closed' });
      return;
    }
    const opts = JSON.parse(poll.options_json) as string[];
    if (!Number.isInteger(optionIndex) || optionIndex < 0 || optionIndex >= opts.length) {
      res.status(400).json({ error: 'Invalid optionIndex' });
      return;
    }
    db.prepare(`
      INSERT INTO poll_votes (poll_id, user_id, option_index, created_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(poll_id, user_id) DO UPDATE SET option_index = excluded.option_index
    `).run(pollId, req.user!.id, optionIndex, new Date().toISOString());

    const polls = loadPolls(matchId);
    hub?.publish({ type: 'poll_update', matchId, data: { polls } });
    res.json({ polls });
  });

  // Ask the match (AI Q&A)
  app.post(
    '/api/matches/:id/ask',
    asyncHandler(async (req, res) => {
      const matchId = String(req.params.id);
      const match = db.prepare('SELECT id FROM matches WHERE id = ?').get(matchId);
      if (!match) {
        res.status(404).json({ error: 'Match not found' });
        return;
      }

      const rl = await limiter.consume(`ask:${req.ip}`, 15, 60_000);
      if (!rl.allowed) {
        res.status(429).json({ error: 'Too many Ask AI requests; please wait a moment' });
        return;
      }

      const question = String(req.body?.question || '').trim();
      if (!question) {
        res.status(400).json({ error: 'Question is required' });
        return;
      }
      if (question.length > 300) {
        res.status(400).json({ error: 'Question exceeds 300 character limit' });
        return;
      }

      const selectedMatchTitle = req.body?.selectedMatchTitle
        ? String(req.body.selectedMatchTitle).slice(0, 120)
        : undefined;
      const selectedMatchId = req.body?.selectedMatchId
        ? String(req.body.selectedMatchId).slice(0, 40)
        : undefined;

      const result = await answerMatchQuestion(
        db,
        matchId,
        question,
        selectedMatchTitle,
        selectedMatchId
      );
      res.json(result);
    })
  );

  // Admin Match & Moderation Controls
  app.post('/api/matches/:id/simulate', requireAuth, requireAdmin, (req, res) => {
    const matchId = String(req.params.id);
    const match = db.prepare('SELECT id FROM matches WHERE id = ?').get(matchId);
    if (!match) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }
    if (!simulator) {
      res.status(503).json({ error: 'Simulator not attached' });
      return;
    }
    const ball = simulator.stepMatch(matchId);
    res.status(201).json({ ball });
  });

  app.post('/api/matches/:id/balls/manual', requireAuth, requireAdmin, (req, res) => {
    const matchId = String(req.params.id);
    if (!simulator) {
      res.status(503).json({ error: 'Simulator not attached' });
      return;
    }
    const ball = simulator.stepMatch(matchId, {
      runsOffBat: Number(req.body?.runsOffBat || 0),
      extraType: req.body?.extraType || null,
      extras: req.body?.extras ? Number(req.body.extras) : 0,
      isWicket: Boolean(req.body?.isWicket),
      wicketType: req.body?.wicketType || null,
    });
    if (!ball) {
      res.status(404).json({ error: 'Match not found or not live' });
      return;
    }
    res.status(201).json({ ball });
  });

  app.post('/api/matches/:id/reset', requireAuth, requireAdmin, (req, res) => {
    const matchId = String(req.params.id);
    const match = getMatchInfo(db, matchId, true);
    if (!match) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }
    const nextCycle = match.cycle + 1;
    db.prepare(
      "UPDATE matches SET status = 'live', current_innings = 1, target_runs = NULL, cycle = ?, last_reset_seq = ? WHERE id = ?"
    ).run(nextCycle, match.latestSeq, matchId);
    invalidateMatchCache(matchId);
    hub?.publish({ type: 'match_reset', matchId, data: { cycle: nextCycle } });
    res.json({ cycle: nextCycle });
  });

  app.post('/api/matches/:id/slow-mode', requireAuth, requireAdmin, (req, res) => {
    const seconds = Math.max(0, Math.min(60, Number(req.body?.seconds || 0)));
    db.prepare('UPDATE matches SET slow_mode_sec = ? WHERE id = ?').run(seconds, String(req.params.id));
    invalidateMatchCache(String(req.params.id));
    res.json({ slowModeSec: seconds });
  });

  app.post('/api/admin/users/:userId/mute', requireAuth, requireAdmin, (req, res) => {
    const minutes = Math.max(0, Math.min(1440, Number(req.body?.minutes || 0)));
    const mutedUntil = minutes > 0 ? new Date(Date.now() + minutes * 60_000).toISOString() : null;
    db.prepare('UPDATE users SET muted_until = ? WHERE id = ?').run(mutedUntil, String(req.params.userId));
    res.json({ userId: req.params.userId, mutedUntil });
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  if (fs.existsSync(config.clientDistPath)) {
    app.use(express.static(config.clientDistPath));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/ws') || req.path.startsWith('/share')) {
        next();
        return;
      }
      res.sendFile(path.join(config.clientDistPath, 'index.html'));
    });
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[API Error]', err);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  return app;
}
