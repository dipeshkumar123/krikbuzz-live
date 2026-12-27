import type { DatabaseSync } from 'node:sqlite';
import type {
  BallRecord,
  BatsmanStat,
  BowlerStat,
  InningsScore,
  MatchInfo,
  PredictionBucket,
} from './types.js';

const matchInfoCache = new Map<string, { info: MatchInfo; cachedAt: number }>();

export function invalidateMatchCache(matchId?: string): void {
  if (matchId) {
    matchInfoCache.delete(matchId);
  } else {
    matchInfoCache.clear();
  }
}

export function formatOvers(legalBalls: number): string {
  const completedOvers = Math.floor(legalBalls / 6);
  const rem = legalBalls % 6;
  return `${completedOvers}.${rem}`;
}

export function calcRunRate(runs: number, legalBalls: number): string {
  if (legalBalls === 0) return '0.00';
  return ((runs * 6) / legalBalls).toFixed(2);
}

export function rowToBall(row: Record<string, unknown>): BallRecord {
  const totalRuns = Number(row.total_runs);
  const legalBalls = Number(row.legal_balls);
  return {
    id: Number(row.id),
    matchId: String(row.match_id),
    seq: Number(row.seq),
    cycle: Number(row.cycle || 1),
    innings: Number(row.innings),
    over: Number(row.over_num),
    ballInOver: Number(row.ball_in_over),
    batsman: String(row.batsman),
    nonStriker: String(row.non_striker),
    bowler: String(row.bowler),
    runsOffBat: Number(row.runs_off_bat),
    extras: Number(row.extras),
    extraType: (row.extra_type as BallRecord['extraType']) || null,
    isLegal: Boolean(row.is_legal),
    isWicket: Boolean(row.is_wicket),
    wicketType: (row.wicket_type as BallRecord['wicketType']) || null,
    dismissedPlayer: row.dismissed_player ? String(row.dismissed_player) : null,
    totalRuns,
    totalWickets: Number(row.total_wickets),
    legalBalls,
    oversDisplay: formatOvers(legalBalls),
    runRate: calcRunRate(totalRuns, legalBalls),
    commentary: String(row.commentary),
    createdAt: String(row.created_at),
  };
}

export function getBallsSince(db: DatabaseSync, matchId: string, sinceSeq: number): BallRecord[] {
  const rows = db
    .prepare('SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC')
    .all(matchId, sinceSeq) as Record<string, unknown>[];
  return rows.map(rowToBall);
}

export function getBallsForCycle(
  db: DatabaseSync,
  matchId: string,
  cycle: number
): BallRecord[] {
  const rows = db
    .prepare('SELECT * FROM balls WHERE match_id = ? AND cycle = ? ORDER BY seq ASC')
    .all(matchId, cycle) as Record<string, unknown>[];
  return rows.map(rowToBall);
}

export function getLastResetSeq(db: DatabaseSync, matchId: string): number {
  const row = db
    .prepare('SELECT COALESCE(last_reset_seq, 0) AS last_reset_seq FROM matches WHERE id = ?')
    .get(matchId) as { last_reset_seq: number } | undefined;
  return row ? Number(row.last_reset_seq) : 0;
}

export function getLatestSeq(db: DatabaseSync, matchId: string): number {
  const ballRow = db
    .prepare('SELECT COALESCE(MAX(seq), 0) AS max_seq FROM balls WHERE match_id = ?')
    .get(matchId) as { max_seq: number } | undefined;
  const matchRow = db
    .prepare('SELECT COALESCE(last_seq, 0) AS last_seq FROM matches WHERE id = ?')
    .get(matchId) as { last_seq: number } | undefined;
  return Math.max(ballRow ? Number(ballRow.max_seq) : 0, matchRow ? Number(matchRow.last_seq) : 0);
}

export function computeInningsScore(
  balls: BallRecord[],
  innings: number,
  battingTeam: string,
  bowlingTeam: string
): InningsScore {
  const innBalls = balls.filter((b) => b.innings === innings);
  const batsmenMap = new Map<string, BatsmanStat>();
  const bowlersMap = new Map<string, BowlerStat>();

  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;

  const ensureBatsman = (name: string): BatsmanStat => {
    let b = batsmenMap.get(name);
    if (!b) {
      b = { name, runs: 0, balls: 0, fours: 0, sixes: 0, strikeRate: '0.0', out: false };
      batsmenMap.set(name, b);
    }
    return b;
  };

  const ensureBowler = (name: string): BowlerStat => {
    let bw = bowlersMap.get(name);
    if (!bw) {
      bw = { name, legalBalls: 0, overs: '0.0', runsConceded: 0, wickets: 0, economy: '0.00' };
      bowlersMap.set(name, bw);
    }
    return bw;
  };

  for (const ball of innBalls) {
    runs += ball.runsOffBat + ball.extras;
    if (ball.isLegal) legalBalls += 1;
    if (ball.isWicket) wickets += 1;

    const bat = ensureBatsman(ball.batsman);
    ensureBatsman(ball.nonStriker);
    bat.runs += ball.runsOffBat;
    if (ball.extraType !== 'wide') {
      bat.balls += 1;
    }
    if (ball.runsOffBat === 4) bat.fours += 1;
    if (ball.runsOffBat === 6) bat.sixes += 1;
    bat.strikeRate = bat.balls > 0 ? ((bat.runs * 100) / bat.balls).toFixed(1) : '0.0';

    if (ball.isWicket && ball.dismissedPlayer) {
      const dismissed = ensureBatsman(ball.dismissedPlayer);
      dismissed.out = true;
      dismissed.dismissal = `${ball.wicketType || 'out'} b ${ball.bowler}`;
    }

    const bw = ensureBowler(ball.bowler);
    if (ball.isLegal) bw.legalBalls += 1;
    if (ball.extraType !== 'bye' && ball.extraType !== 'legbye') {
      bw.runsConceded += ball.runsOffBat + ball.extras;
    }
    if (ball.isWicket && ball.wicketType !== 'runout') {
      bw.wickets += 1;
    }
    bw.overs = formatOvers(bw.legalBalls);
    bw.economy = bw.legalBalls > 0 ? ((bw.runsConceded * 6) / bw.legalBalls).toFixed(2) : '0.00';
  }

  const lastBall = innBalls[innBalls.length - 1];
  const currentOver = Math.floor(legalBalls / 6) + 1;
  const currentOverBalls = innBalls
    .filter((b) => b.over === currentOver)
    .map((b) => {
      if (b.isWicket) return 'W';
      if (b.extraType === 'wide') return `${b.runsOffBat + b.extras}wd`;
      if (b.extraType === 'noball') return `${b.runsOffBat + b.extras}nb`;
      return String(b.runsOffBat + b.extras);
    });

  return {
    innings,
    battingTeam,
    bowlingTeam,
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: calcRunRate(runs, legalBalls),
    currentOver,
    currentOverBalls,
    batsmen: Array.from(batsmenMap.values()),
    bowlers: Array.from(bowlersMap.values()),
    striker: lastBall ? lastBall.batsman : null,
    nonStriker: lastBall ? lastBall.nonStriker : null,
    currentBowler: lastBall ? lastBall.bowler : null,
  };
}

export function getMatchInfo(db: DatabaseSync, matchId: string, skipCache = false): MatchInfo | null {
  if (!skipCache) {
    const cached = matchInfoCache.get(matchId);
    if (cached && Date.now() - cached.cachedAt < 1500) {
      return cached.info;
    }
  }

  const row = db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId) as
    | Record<string, unknown>
    | undefined;
  if (!row) return null;

  const cycle = Number(row.cycle || 1);
  const cycleBalls = getBallsForCycle(db, matchId, cycle);
  const currentInnings = Number(row.current_innings);
  const teamA = String(row.team_a);
  const teamB = String(row.team_b);

  const battingTeam = currentInnings === 1 ? teamA : teamB;
  const bowlingTeam = currentInnings === 1 ? teamB : teamA;

  const scorecard = computeInningsScore(cycleBalls, currentInnings, battingTeam, bowlingTeam);
  const firstInnings =
    currentInnings === 2 ? computeInningsScore(cycleBalls, 1, teamA, teamB) : undefined;

  const latestSeq = getLatestSeq(db, matchId);

  const info: MatchInfo = {
    id: String(row.id),
    title: String(row.title),
    teamA,
    teamB,
    status: String(row.status) as MatchInfo['status'],
    currentInnings,
    maxOvers: Number(row.max_overs),
    targetRuns: row.target_runs !== null && row.target_runs !== undefined ? Number(row.target_runs) : null,
    cycle,
    latestSeq,
    scorecard,
    firstInnings,
  };

  matchInfoCache.set(matchId, { info, cachedAt: Date.now() });
  return info;
}

export function getBucketForRuns(runs: number): PredictionBucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function calculatePredictionPoints(predicted: PredictionBucket, actual: PredictionBucket): number {
  if (predicted === actual) return 10;
  const order: PredictionBucket[] = ['0-5', '6-10', '11+'];
  const diff = Math.abs(order.indexOf(predicted) - order.indexOf(actual));
  return diff === 1 ? 3 : 0;
}

export function scoreOverPredictions(
  db: DatabaseSync,
  matchId: string,
  cycle: number,
  innings: number,
  overNum: number
): { actualRuns: number; actualBucket: PredictionBucket; scoredCount: number } {
  const sumRow = db
    .prepare(
      'SELECT COALESCE(SUM(runs_off_bat + extras), 0) AS over_runs FROM balls WHERE match_id = ? AND cycle = ? AND innings = ? AND over_num = ?'
    )
    .get(matchId, cycle, innings, overNum) as { over_runs: number };

  const actualRuns = Number(sumRow.over_runs);
  const actualBucket = getBucketForRuns(actualRuns);

  const pending = db
    .prepare(
      'SELECT id, bucket FROM predictions WHERE match_id = ? AND cycle = ? AND innings = ? AND over_num = ? AND points_awarded IS NULL'
    )
    .all(matchId, cycle, innings, overNum) as { id: string; bucket: PredictionBucket }[];

  const updateStmt = db.prepare('UPDATE predictions SET points_awarded = ? WHERE id = ?');
  for (const pred of pending) {
    const pts = calculatePredictionPoints(pred.bucket, actualBucket);
    updateStmt.run(pts, pred.id);
  }

  return { actualRuns, actualBucket, scoredCount: pending.length };
}
