import type { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import {
  formatOvers,
  calcRunRate,
  getLatestSeq,
  getMatchInfo,
  scoreOverPredictions,
} from './matchEngine.js';
import {
  buildDeterministicCommentary,
  generateAiBallCommentary,
  generateInningsHighlights,
} from './aiService.js';
import type { WsHub } from './wsHub.js';
import type { BallRecord } from './types.js';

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

export class MatchSimulator {
  private db: DatabaseSync;
  private hub: WsHub;
  private timer: NodeJS.Timeout | null = null;
  private states = new Map<string, MatchSimState>();

  constructor(db: DatabaseSync, hub: WsHub) {
    this.db = db;
    this.hub = hub;
  }

  public start(intervalMs = 2500): void {
    if (this.timer) return;
    // Emit an initial ball immediately if demo has 0 balls
    const info = getMatchInfo(this.db, 'demo');
    if (info && info.latestSeq === 0) {
      this.stepMatch('demo');
    }
    this.timer = setInterval(() => {
      this.stepMatch('demo');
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
    const match = getMatchInfo(this.db, matchId);
    if (!match) return null;

    const st = this.getState(matchId);
    const battingSquad = match.currentInnings === 1 ? TEAM_A_PLAYERS : TEAM_B_PLAYERS;
    const bowlingSquad = match.currentInnings === 1 ? TEAM_B_PLAYERS : TEAM_A_PLAYERS;

    const score = match.scorecard;
    const currentOver = Math.floor(score.legalBalls / 6) + 1;
    const ballInOver = (score.legalBalls % 6) + 1;

    // Pick outcome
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
        match_id, seq, innings, over_num, ball_in_over, batsman, non_striker, bowler,
        runs_off_bat, extras, extra_type, is_legal, is_wicket, wicket_type, dismissed_player,
        total_runs, total_wickets, legal_balls, commentary, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
      .run(
        ball.matchId,
        ball.seq,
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

      this.db
        .prepare('UPDATE matches SET last_seq = ? WHERE id = ?')
        .run(ball.seq, matchId);

      // Broadcast ball immediately (never blocked by AI)
    this.hub.publish({ type: 'ball', matchId, data: ball });

    // Non-blocking AI commentary enrichment (only on key events or every 3rd ball to preserve LLM rate limit)
    if (ball.isWicket || ball.runsOffBat >= 4 || ball.seq % 3 === 0) {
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
      const scored = scoreOverPredictions(this.db, matchId, match.currentInnings, currentOver);
      this.hub.publish({
        type: 'over_scored',
        matchId,
        data: { innings: match.currentInnings, over: currentOver, ...scored },
      });
      // Swap strike & rotate bowler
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
      void this.handleInningsEnd(matchId, match.currentInnings, match.cycle);
    }

    return ball;
  }

  private async handleInningsEnd(matchId: string, endedInnings: number, cycle: number): Promise<void> {
    const updatedInfo = getMatchInfo(this.db, matchId);
    if (!updatedInfo) return;

    const score = updatedInfo.scorecard;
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

    if (endedInnings === 1) {
      const target = score.runs + 1;
      this.db
        .prepare('UPDATE matches SET current_innings = 2, target_runs = ? WHERE id = ?')
        .run(target, matchId);
      this.states.set(matchId, { strikerIdx: 0, nonStrikerIdx: 1, nextBatIdx: 2, bowlerIdx: 10 });
    } else {
      // Loop forever: start a fresh cycle while keeping seq monotonically increasing
      const nextCycle = cycle + 1;
      this.db
        .prepare('UPDATE matches SET current_innings = 1, target_runs = NULL, cycle = ? WHERE id = ?')
        .run(nextCycle, matchId);
      // Clear current match's old cycle balls so scorecard starts fresh, while seq continues from MAX
      // Actually, keeping a sentinel or simply deleting balls from older cycle?
      // Wait: if we delete balls, getLatestSeq would drop to 0!
      // Instead, let's keep the latest ball's seq or store seq in matches, OR simply:
      // Let's check: if we delete balls, reconnecting clients with since=<seq> would miss nothing,
      // and we can ensure nextSeq = Math.max(getLatestSeq, lastKnownSeq) + 1!
      // Even cleaner: keep balls in DB and add a `cycle` filter, OR delete old cycle balls after recording last_seq.
      // Let's add `last_seq`? No, keeping all balls in SQLite is tiny (60 balls per match!).
      // Wait: if we keep old cycle balls, computeInningsScore should only count balls from the current cycle!
      // Let's keep it super clean: reset demo match balls only if > 500 balls, or filter by cycle.
      // Actually, deleting old cycle balls is fine IF getLatestSeq tracks a monotonic counter in memory/matches!
      // Let's check: in demo, 2 innings * 5 overs = ~60 balls. Deleting old balls when cycle > 1:
      // Wait: if a client reconnects with since=55 and we deleted balls 1..60, that's fine because cycle 2 starts at seq=61!
      // Let's store `last_seq` in `matches`? Even simpler: let's just keep a monotonic `seqCounter` in `MatchSimulator` or `matches`?
      // Actually, if we delete balls from `cycle` when starting `nextCycle`, we can store `seq_offset` or just NOT delete balls if we filter by `id > cycle_start_id`?
      // Wait: `GET /api/matches/:id/balls?since=<seq>` returns balls after `seq`. Keeping the last 200 balls is tiny and zero risk.
      // Let's just delete balls older than `seq - 120` only when `seq > 240`, AND filter `computeInningsScore` by latest cycle?
      // For simplicity and 100% correctness: let's add `cycle` to `balls`? No, we already created `balls` without `cycle`.
      // Let's just delete `balls` and `predictions` for `matchId` when starting a new cycle? No, if we delete `balls`, `MAX(seq)` becomes 0 unless we track `seq`.
      // Easy fix: insert a `seq_tracker` or update `matches.target_runs`? No, let's just add `last_seq INTEGER NOT NULL DEFAULT 0` to `matches`!
      this.db.prepare('DELETE FROM balls WHERE match_id = ?').run(matchId);
      this.states.set(matchId, { strikerIdx: 0, nonStrikerIdx: 1, nextBatIdx: 2, bowlerIdx: 10 });
      this.hub.publish({
        type: 'match_reset',
        matchId,
        data: { cycle: nextCycle },
      });
    }
  }
}
