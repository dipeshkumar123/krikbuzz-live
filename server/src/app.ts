import express from 'express';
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
import { config } from './config.js';
import type { WsHub } from './wsHub.js';
import type { MatchSimulator } from './simulator.js';
import type { PredictionBucket } from './types.js';

const VALID_BUCKETS = new Set<PredictionBucket>(['0-5', '6-10', '11+']);

export function createApp(db: DatabaseSync, hub?: WsHub, simulator?: MatchSimulator) {
  const app = express();
  app.use(cors());
  app.use(express.json());

  // Sliding window rate limiter for chat: 5 messages per 10 seconds per user
  const chatTimestamps = new Map<string, number[]>();

  // Health
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  // Real-time live cricket + world sports scores (fetched live from ESPNcricinfo & ESPN, not stored in DB)
  app.get('/api/live-scores', async (req, res) => {
    const force = req.query.refresh === '1';
    const [cricketData, otherSports] = await Promise.all([
      fetchRealLiveMatches(force),
      fetchOtherSportsMatches(force),
    ]);
    res.json({
      ...cricketData,
      matches: [...cricketData.matches, ...otherSports],
      source: 'ESPNcricinfo & ESPN Live',
    });
  });

  app.get('/api/live-scores/:id', async (req, res) => {
    const detail = await fetchRealMatchDetail(String(req.params.id));
    if (!detail) {
      res.status(404).json({ error: 'Live match details not available' });
      return;
    }
    res.json({ detail });
  });

  // Auth
  app.post('/api/auth/signup', (req, res) => {
    const { email, password, name } = req.body || {};
    const result = signupUser(db, email || '', password || '', name || '');
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.status(201).json(result);
  });

  app.post('/api/auth/login', (req, res) => {
    const { email, password } = req.body || {};
    const result = loginUser(db, email || '', password || '');
    if ('error' in result) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result);
  });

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

  // Predictions
  app.post('/api/matches/:id/predictions', requireAuth, (req: AuthRequest, res) => {
    const matchId = String(req.params.id);
    const match = getMatchInfo(db, matchId);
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

    // Lock if over has already started or innings already passed
    if (innNum < match.currentInnings) {
      res.status(409).json({ error: 'Predictions locked: innings already completed' });
      return;
    }
    if (innNum === match.currentInnings) {
      const existingBallInOver = db
        .prepare(
          'SELECT 1 FROM balls WHERE match_id = ? AND innings = ? AND over_num = ? LIMIT 1'
        )
        .get(matchId, innNum, overNum);
      if (existingBallInOver || overNum < match.scorecard.currentOver) {
        res.status(409).json({ error: `Predictions locked: over ${overNum} has already started` });
        return;
      }
    }

    const userId = req.user!.id;
    const duplicate = db
      .prepare(
        'SELECT id FROM predictions WHERE match_id = ? AND user_id = ? AND innings = ? AND over_num = ?'
      )
      .get(matchId, userId, innNum, overNum);
    if (duplicate) {
      res.status(409).json({ error: 'You already submitted a prediction for this over' });
      return;
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO predictions (id, match_id, user_id, innings, over_num, bucket, points_awarded, created_at)
      VALUES (?, ?, ?, ?, ?, ?, NULL, ?)
    `).run(id, matchId, userId, innNum, overNum, bucket, now);

    res.status(201).json({
      prediction: {
        id,
        matchId,
        userId,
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
    const rows = db
      .prepare(
        'SELECT id, match_id, innings, over_num, bucket, points_awarded, created_at FROM predictions WHERE match_id = ? AND user_id = ? ORDER BY innings DESC, over_num DESC'
      )
      .all(matchId, req.user!.id) as Record<string, unknown>[];

    res.json({
      predictions: rows.map((r) => ({
        id: r.id,
        matchId: r.match_id,
        innings: Number(r.innings),
        over: Number(r.over_num),
        bucket: r.bucket,
        pointsAwarded: r.points_awarded !== null ? Number(r.points_awarded) : null,
        createdAt: r.created_at,
      })),
    });
  });

  // Leaderboard
  app.get('/api/matches/:id/leaderboard', (req, res) => {
    const match = db.prepare('SELECT id FROM matches WHERE id = ?').get(req.params.id);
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
      WHERE p.match_id = ?
      GROUP BY u.id, u.name
      ORDER BY points DESC, exact_hits DESC, predictions_count ASC
      LIMIT 50
    `)
      .all(req.params.id) as Record<string, unknown>[];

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

  app.post('/api/matches/:id/chat', requireAuth, async (req: AuthRequest, res) => {
    const matchId = String(req.params.id);
    const match = db.prepare('SELECT id FROM matches WHERE id = ?').get(matchId);
    if (!match) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }

    const userId = req.user!.id;
    const nowMs = Date.now();
    const windowMs = 10_000;
    const recent = (chatTimestamps.get(userId) || []).filter((ts) => nowMs - ts < windowMs);
    if (recent.length >= 5) {
      chatTimestamps.set(userId, recent);
      res.status(429).json({ error: 'Rate limit exceeded: max 5 messages per 10 seconds' });
      return;
    }

    const text = String(req.body?.text || '').trim();
    const mod = await moderateChatText(text);
    if (!mod.allowed) {
      res.status(422).json({ error: mod.reason || 'Message blocked by moderation' });
      return;
    }

    recent.push(nowMs);
    chatTimestamps.set(userId, recent);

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
  });

  // Ask the match (AI Q&A)
  app.post('/api/matches/:id/ask', async (req, res) => {
    const matchId = String(req.params.id);
    const match = db.prepare('SELECT id FROM matches WHERE id = ?').get(matchId);
    if (!match) {
      res.status(404).json({ error: 'Match not found' });
      return;
    }
    const question = String(req.body?.question || '').trim();
    const selectedMatchTitle = req.body?.selectedMatchTitle
      ? String(req.body.selectedMatchTitle)
      : undefined;
    const selectedMatchId = req.body?.selectedMatchId
      ? String(req.body.selectedMatchId)
      : undefined;
    const answer = await answerMatchQuestion(
      db,
      matchId,
      question,
      selectedMatchTitle,
      selectedMatchId
    );
    res.json({ answer });
  });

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

  return app;
}
