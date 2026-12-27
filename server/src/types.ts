export type PredictionBucket = '0-5' | '6-10' | '11+';

export interface BallRecord {
  id?: number;
  matchId: string;
  seq: number;
  cycle: number;
  innings: number;
  over: number;
  ballInOver: number;
  batsman: string;
  nonStriker: string;
  bowler: string;
  runsOffBat: number;
  extras: number;
  extraType: 'wide' | 'noball' | 'bye' | 'legbye' | null;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: 'bowled' | 'caught' | 'lbw' | 'runout' | null;
  dismissedPlayer: string | null;
  totalRuns: number;
  totalWickets: number;
  legalBalls: number;
  oversDisplay: string;
  runRate: string;
  commentary: string;
  createdAt: string;
}

export interface BatsmanStat {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: string;
  out: boolean;
  dismissal?: string;
}

export interface BowlerStat {
  name: string;
  legalBalls: number;
  overs: string;
  runsConceded: number;
  wickets: number;
  economy: string;
}

export interface InningsScore {
  innings: number;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: string;
  currentOver: number;
  currentOverBalls: string[];
  batsmen: BatsmanStat[];
  bowlers: BowlerStat[];
  striker: string | null;
  nonStriker: string | null;
  currentBowler: string | null;
}

export interface MatchInfo {
  id: string;
  title: string;
  teamA: string;
  teamB: string;
  status: 'live' | 'innings_break' | 'completed';
  currentInnings: number;
  maxOvers: number;
  targetRuns: number | null;
  cycle: number;
  latestSeq: number;
  scorecard: InningsScore;
  firstInnings?: InningsScore;
}

export interface InningsSummary {
  id: string;
  matchId: string;
  innings: number;
  cycle: number;
  battingTeam: string;
  totalRuns: number;
  totalWickets: number;
  overs: string;
  highlights: string[];
  createdAt: string;
}
