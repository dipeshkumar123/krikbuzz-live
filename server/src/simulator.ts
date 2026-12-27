import type { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import {
  formatOvers,
  calcRunRate,
  getLatestSeq,
  getMatchInfo,
  invalidateMatchCache,
  scoreOverPredictions,
} from './matchEngine.js';
import {
  buildDeterministicCommentary,
  generateAiBallCommentary,
  generateInningsHighlights,
} from './aiService.js';
import type { WsHub } from './wsHub.js';
import type { BallRecord, InningsScore } from './types.js';

const TEAM_A_PLAYERS = [
  'Rohit Sharma',
  'Virat Kohli',
  'Suryakumar Yadav',
  'Rishabh Pant',
  'Hardik Pandya',
  'Ravindra Jadeja',
  'Axar Patel',
  'Jasprit Bumrah',
  'Kuldeep Yadav',
  'Mohammed Shami',
  'Arshdeep Singh',
];

const TEAM_B_PLAYERS = [
  'Travis Head',
  'Mitchell Marsh',
  'Steve Smith',
  'Glenn Maxwell',
  'Marcus Stoinis',
  'Tim David',
  'Pat Cummins',
  'Mitchell Starc',
  'Adam Zampa',
  'Josh Hazlewood',
  'Nathan Ellis',
];

interface MatchSimState {
  strikerIdx: number;
  nonStrikerIdx: number;
  nextBatIdx: number;
  bowlerIdx: number;
}

const LEADER_KEY = 'krikbuzz:sim:leader';

export class MatchSimulator {
  private db: DatabaseSync;
  private hub: WsHub;
  private timer: NodeJS.Timeout | null = null;
  private states = new Map<string, MatchSimState>();
  private transitioning = new Set<string>();
  private instanceId = crypto.randomUUID();

  constructor(db: DatabaseSync, hub: WsHub) {
    this.db = db;
    this.hub = hub;
  }

  private async tryAcquireLeaderLock(ttlMs: number): Promise<boolean> {
    const redis = this.hub.getRedisClient();
    if (!redis) return true; // Single-instance mode
    try {
      const current = await redis.get(LEADER_KEY);
      if (current === this.instanceId) {
        await redis.pexpire(LEADER_KEY, ttlMs);
        return true;
      }
      const res = await redis.set(LEADER_KEY, this.instanceId, 'PX', ttlMs, 'NX');
      return res === 'OK';
    } catch {
      return true;
    }
  }

  public start(intervalMs = 2500): void {
    if (this.timer) return;
    const info = getMatchInfo(this.db, 'demo', true);
    if (info && info.latestSeq === 0) {
      void this.tryAcquireLeaderLock(Math.max(intervalMs * 2, 5000)).then((isLeader) => {
        if (isLeader) this.stepMatch('demo');
      });
    }
    this.timer = setInterval(() => {
      void this.tryAcquireLeaderLock(Math.max(intervalMs * 2, 5000)).then((isLeader) => {
        if (isLeader) this.stepMatch('demo');
      });
    }, intervalMs);
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private getState(matchId: string): MatchSimState {
    let st = this.states.get(matchId);
    if (!st) {
      st = { strikerIdx: 0, nonStrikerIdx: 1, nextBatIdx: 2, bowlerIdx: 10 };
      this.states.set(matchId, st);
    }
    return st;
  }

  public stepMatch(matchId: string): BallRecord | null {
    if (this.transitioning.has(matchId)) return null;
    const match = getMatchInfo(this.db, matchId, true);
    if (!match || match.status !== 'live') return null;

    const st = this.getState(matchId);
    const battingSquad = match.currentInnings === 1 ? TEAM_A_PLAYERS : TEAM_B_PLAYERS;
    const bowlingSquad = match.currentInnings === 1 ? TEAM_B_PLAYERS : TEAM_A_PLAYERS;

    const score = match.scorecard;
    const currentOver = Math.floor(score.legalBalls / 6) + 1;
    const ballInOver = (score.legalBalls % 6) + 1;

    const roll = Math.random();
    let runsOffBat = 0;
    let extras = 0;
    let extraType: BallRecord['extraType'] = null;
    let isLegal = true;
    let isWicket = false;
    let wicketType: BallRecord['wicketType'] = null;
    let dismissedPlayer: string | null = null;

    if (roll < 0.25) {
      runsOffBat = 0;
    } else if (roll < 0.56) {
      runsOffBat = 1;
    } else if (roll < 0.70) {
      runsOffBat = 2;
    } else if (roll < 0.82) {
      runsOffBat = 4;
    } else if (roll < 0.90) {
      runsOffBat = 6;
    } else if (roll < 0.94) {
      extras = 1;
      extraType = 'wide';
      isLegal = false;
    } else if (roll < 0.96) {
      extras = 1;
      extraType = 'noball';
      runsOffBat = Math.random() < 0.4 ? 1 : 0;
      isLegal = false;
    } else {
      isWicket = true;
      const wTypes: Array<NonNullable<BallRecord['wicketType']>> = ['caught', 'bowled', 'lbw', 'runout'];
      wicketType = wTypes[Math.floor(Math.random() * wTypes.length)];
      dismissedPlayer = battingSquad[st.strikerIdx];
    }

    const batsman = battingSquad[st.strikerIdx] || battingSquad[0];
    const nonStriker = battingSquad[st.nonStrikerIdx] || battingSquad[1];
    const bowler = bowlingSquad[st.bowlerIdx % bowlingSquad.length];

    const newTotalRuns = score.runs + runsOffBat + extras;
    const newTotalWickets = score.wickets + (isWicket ? 1 : 0);
    const newLegalBalls = score.legalBalls + (isLegal ? 1 : 0);
    const nextSeq = getLatestSeq(this.db, matchId) + 1;
    const now = new Date().toISOString();

    const baseBall: Omit<BallRecord, 'commentary'> = {
      matchId,
      seq: nextSeq,
      cycle: match.cycle,
      innings: match.currentInnings,
      over: currentOver,
      ballInOver,
      batsman,
      nonStriker,
      bowler,
      runsOffBat,
      extras,
      extraType,
      isLegal,
      isWicket,
      wicketType,
      dismissedPlayer,
      totalRuns: newTotalRuns,
      totalWickets: newTotalWickets,
      legalBalls: newLegalBalls,
      oversDisplay: formatOvers(newLegalBalls),
      runRate: calcRunRate(newTotalRuns, newLegalBalls),
      createdAt: now,
    };

    const commentary = buildDeterministicCommentary(baseBall);
    const ball: BallRecord = { ...baseBall, commentary };

    this.db
      .prepare(`
      INSERT INTO balls (
        match_id, seq, cycle, innings, over_num, ball_in_over, batsman, non_striker, bowler,
        runs_off_bat, extras, extra_type, is_legal, is_wicket, wicket_type, dismissed_player,
        total_runs, total_wickets, legal_balls, commentary, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
      .run(
        ball.matchId,
        ball.seq,
        ball.cycle,
        ball.innings,
        ball.over,
        ball.ballInOver,
        ball.batsman,
        ball.nonStriker,
        ball.bowler,
        ball.runsOffBat,
        ball.extras,
        ball.extraType,
        ball.isLegal ? 1 : 0,
        ball.isWicket ? 1 : 0,
        ball.wicketType,
        ball.dismissedPlayer,
        ball.totalRuns,
        ball.totalWickets,
        ball.legalBalls,
        ball.commentary,
        ball.createdAt
      );

    this.db.prepare('UPDATE matches SET last_seq = ? WHERE id = ?').run(ball.seq, matchId);
    invalidateMatchCache(matchId);

    // Broadcast ball immediately (never blocked by AI)
    this.hub.publish({ type: 'ball', matchId, data: ball });

    // Non-blocking AI commentary enrichment (throttled to wickets or every 6th ball)
    if (ball.isWicket || ball.seq % 6 === 0) {
      void generateAiBallCommentary(ball).then((aiLine) => {
        if (aiLine) {
          this.db.prepare('UPDATE balls SET commentary = ? WHERE match_id = ? AND seq = ?').run(aiLine, matchId, ball.seq);
          this.hub.publish({ type: 'commentary', matchId, seq: ball.seq, commentary: aiLine });
        }
      });
    }

    // Update batter rotation
    if (isWicket) {
      if (st.nextBatIdx < battingSquad.length) {
        st.strikerIdx = st.nextBatIdx;
        st.nextBatIdx += 1;
      }
    } else if (runsOffBat % 2 === 1) {
      const tmp = st.strikerIdx;
      st.strikerIdx = st.nonStrikerIdx;
      st.nonStrikerIdx = tmp;
    }

    // Check over completion (6th legal ball)
    const overCompleted = isLegal && newLegalBalls % 6 === 0;
    if (overCompleted) {
      const scored = scoreOverPredictions(this.db, matchId, match.cycle, match.currentInnings, currentOver);
      this.hub.publish({
        type: 'over_scored',
        matchId,
        data: { innings: match.currentInnings, over: currentOver, ...scored },
      });
      const tmp = st.strikerIdx;
      st.strikerIdx = st.nonStrikerIdx;
      st.nonStrikerIdx = tmp;
      st.bowlerIdx = st.bowlerIdx <= 6 ? 10 : st.bowlerIdx - 1;
    }

    // Check innings end
    const maxLegalBalls = match.maxOvers * 6;
    const chasedTarget =
      match.currentInnings === 2 && match.targetRuns !== null && newTotalRuns >= match.targetRuns;
    const inningsEnded = newLegalBalls >= maxLegalBalls || newTotalWickets >= 10 || chasedTarget;

    if (inningsEnded) {
      this.transitionInningsSync(matchId, match.currentInnings, match.cycle, ball.seq);
    }

    return ball;
  }

  private transitionInningsSync(
    matchId: string,
    endedInnings: number,
    cycle: number,
    lastSeq: number
  ): void {
    this.transitioning.add(matchId);
    const updatedInfo = getMatchInfo(this.db, matchId, true);
    if (!updatedInfo) {
      this.transitioning.delete(matchId);
      return;
    }

    const endedScore: InningsScore = updatedInfo.scorecard;

    // Update match state synchronously FIRST so no extra balls can land in the finished innings
    if (endedInnings === 1) {
      const target = endedScore.runs + 1;
      this.db
        .prepare("UPDATE matches SET status = 'innings_break', current_innings = 2, target_runs = ? WHERE id = ?")
        .run(target, matchId);
      this.states.set(matchId, { strikerIdx: 0, nonStrikerIdx: 1, nextBatIdx: 2, bowlerIdx: 10 });
      invalidateMatchCache(matchId);
      // Resume play synchronously on next tick after brief break status
      this.db.prepare("UPDATE matches SET status = 'live' WHERE id = ?").run(matchId);
      invalidateMatchCache(matchId);
    } else {
      const nextCycle = cycle + 1;
      this.db
        .prepare(
          "UPDATE matches SET status = 'completed', current_innings = 1, target_runs = NULL, cycle = ?, last_reset_seq = ? WHERE id = ?"
        )
        .run(nextCycle, lastSeq, matchId);
      this.db.prepare("UPDATE matches SET status = 'live' WHERE id = ?").run(matchId);
      this.states.set(matchId, { strikerIdx: 0, nonStrikerIdx: 1, nextBatIdx: 2, bowlerIdx: 10 });
      invalidateMatchCache(matchId);
      this.hub.publish({
        type: 'match_reset',
        matchId,
        data: { cycle: nextCycle },
      });
    }

    this.transitioning.delete(matchId);

    // Generate AI innings highlights asynchronously after state transition
    void this.persistInningsHighlights(matchId, endedInnings, cycle, endedScore);
  }

  private async persistInningsHighlights(
    matchId: string,
    endedInnings: number,
    cycle: number,
    score: InningsScore
  ): Promise<void> {
    try {
      const highlights = await generateInningsHighlights(score);
      const summaryId = crypto.randomUUID();
      const now = new Date().toISOString();

      this.db
        .prepare(`
        INSERT INTO innings_summaries (
          id, match_id, innings, cycle, batting_team, total_runs, total_wickets, overs, highlights_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
        .run(
          summaryId,
          matchId,
          endedInnings,
          cycle,
          score.battingTeam,
          score.runs,
          score.wickets,
          score.overs,
          JSON.stringify(highlights),
          now
        );

      this.hub.publish({
        type: 'innings_summary',
        matchId,
        data: {
          id: summaryId,
          innings: endedInnings,
          cycle,
          battingTeam: score.battingTeam,
          totalRuns: score.runs,
          totalWickets: score.wickets,
          overs: score.overs,
          highlights,
        },
      });
    } catch (err) {
      console.error('[Simulator] Failed to persist innings highlights:', err);
    }
  }
}
