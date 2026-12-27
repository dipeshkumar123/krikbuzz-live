export type PredictionBucket = '0-5' | '6-10' | '11+';
export type BallPredictionOutcome = 'dot' | '1' | '2' | '4' | '6' | 'wicket';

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

export interface OverSummary {
  over: number;
  runs: number;
  wickets: number;
  cumulativeRuns: number;
}

export interface PartnershipStat {
  wicketNumber: number;
  batters: string;
  runs: number;
  balls: number;
}

export interface FallOfWicket {
  wicket: number;
  runs: number;
  over: string;
  player: string;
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
  overBreakdown: OverSummary[];
  partnerships: PartnershipStat[];
  fallOfWickets: FallOfWicket[];
}

export interface MatchEquation {
  winProbA: number;
  winProbB: number;
  equation: string;
  requiredRunRate: string | null;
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
  slowModeSec: number;
  equation: MatchEquation;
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
