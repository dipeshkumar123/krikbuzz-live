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
import { getBallsSince, getMatchInfo } from './matchEngine.js';
import { answerMatchQuestion, moderateChatText } from './aiService.js';
import {
  fetchOtherSportsMatches,
  fetchRealLiveMatches,
  fetchRealMatchDetail,
} from './liveFeed.js';
import { RateLimiter } from './rateLimit.js';
import { config } from './config.js';
import type { WsHub } from './wsHub.js';
import type { MatchSimulator } from './simulator.js';
import type { PredictionBucket } from './types.js';

const VALID_BUCKETS = new Set<PredictionBucket>(['0-5', '6-10', '11+']);

function asyncHandler(
  fn: (req: AuthRequest, res: Response, next: NextFunction) => Promise<void>
) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req as AuthRequest, res, next)).catch(next);
  };
}

export function createApp(db: DatabaseSync, hub?: WsHub, simulator?: MatchSimulator) {
  const app = express();
  app.set('trust proxy', 1);

  // Security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'geolocation=(), camera=()');
    next();
  });

  // Restricted CORS
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) return callback(null, true);
        if (config.corsOrigins.length > 0) {
          return callback(null, config.corsOrigins.includes(origin));
        }
        if (
          origin.startsWith('http://localhost:') ||
          origin.startsWith('http://127.0.0.1:')
        ) {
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

  // Request logging + basic metrics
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

  // Health (verifies DB connectivity while keeping exact { status: "ok" } contract)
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

  // Real-time live cricket + world sports scores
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

  // Auth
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

  // Matches
  app.get('/api/matches', (_req, res) => {
    const rows = db.prepare('SELECT id FROM matches ORDER BY created_at ASC').all() as {
      id: string;
    }[];
    const matches = rows.map((r) => getMatchInfo(db, r.id)).filter(Boolean);
    res.json({ matches });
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

    res.json({
      match,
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

  // Predictions (scoped by match.cycle so cycle 2+ resets cleanly)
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

  // Leaderboard (scoped to current match cycle)
  app.get('/api/matches/:id/leaderboard', (req, res) => {
    const match = getMatchInfo(db, req.params.id);
    if (!match) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }

    const rows = db
      .prepare(`
      SELECT
        u.id AS user_id,
        u.name AS name,
        COALESCE(SUM(p.points_awarded), 0) AS points,
        COUNT(p.id) AS predictions_count,
        SUM(CASE WHEN p.points_awarded = 10 THEN 1 ELSE 0 END) AS exact_hits
      FROM predictions p
      JOIN users u ON u.id = p.user_id
      WHERE p.match_id = ? AND p.cycle = ?
      GROUP BY u.id, u.name
      ORDER BY points DESC, exact_hits DESC, predictions_count ASC
      LIMIT 50
    `)
      .all(req.params.id, match.cycle) as Record<string, unknown>[];

    res.json({
      leaderboard: rows.map((r, idx) => ({
        rank: idx + 1,
        userId: r.user_id,
        name: r.name,
        points: Number(r.points),
        predictionsCount: Number(r.predictions_count),
        exactHits: Number(r.exact_hits),
      })),
    });
  });

  // Chat
  app.get('/api/matches/:id/chat', (req, res) => {
    const rows = db
      .prepare(
        'SELECT id, match_id, user_id, user_name, user_role, text, created_at FROM chat_messages WHERE match_id = ? ORDER BY created_at DESC LIMIT 50'
      )
      .all(req.params.id) as Record<string, unknown>[];

    res.json({
      messages: rows.reverse().map((r) => ({
        id: r.id,
        matchId: r.match_id,
        userId: r.user_id,
        userName: r.user_name,
        userRole: r.user_role,
        text: r.text,
        createdAt: r.created_at,
      })),
    });
  });

  app.post(
    '/api/matches/:id/chat',
    requireAuth,
    asyncHandler(async (req, res) => {
      const matchId = String(req.params.id);
      const match = db.prepare('SELECT id FROM matches WHERE id = ?').get(matchId);
      if (!match) {
        res.status(404).json({ error: 'Match not found' });
        return;
      }

      const userId = req.user!.id;
      // Count EVERY chat attempt (including blocked messages) toward the 5/10s limit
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
        createdAt: new Date().toISOString(),
      };

      db.prepare(`
        INSERT INTO chat_messages (id, match_id, user_id, user_name, user_role, text, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(msg.id, msg.matchId, msg.userId, msg.userName, msg.userRole, msg.text, msg.createdAt);

      hub?.publish({ type: 'chat', matchId, data: msg });
      res.status(201).json({ message: msg });
    })
  );

  // Ask the match (AI Q&A) with rate limit & input cap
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

      const answer = await answerMatchQuestion(
        db,
        matchId,
        question,
        selectedMatchTitle,
        selectedMatchId
      );
      res.json({ answer });
    })
  );

  // Admin simulate endpoint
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

  // JSON 404 for unknown /api routes
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found' });
  });

  // Serve static frontend in production if built
  if (fs.existsSync(config.clientDistPath)) {
    app.use(express.static(config.clientDistPath));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/ws')) {
        next();
        return;
      }
      res.sendFile(path.join(config.clientDistPath, 'index.html'));
    });
  }

  // Global JSON error handler
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[API Error]', err);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  return app;
}
