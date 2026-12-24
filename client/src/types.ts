export type PredictionBucket = '0-5' | '6-10' | '11+';

export interface User {
  id: string;
  email: string;
  name: string;
  role: 'fan' | 'admin';
}

export interface BallEvent {
  matchId: string;
  seq: number;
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
  wicketType: string | null;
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
  status: string;
  currentInnings: number;
  maxOvers: number;
  targetRuns: number | null;
  cycle: number;
  latestSeq: number;
  scorecard: InningsScore;
  firstInnings?: InningsScore;
}

export interface PredictionItem {
  id: string;
  matchId: string;
  innings: number;
  over: number;
  bucket: PredictionBucket;
  pointsAwarded: number | null;
  createdAt: string;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  points: number;
  predictionsCount: number;
  exactHits: number;
}

export interface ChatMessage {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  userRole: string;
  text: string;
  createdAt: string;
}

export interface InningsSummary {
  id: string;
  innings: number;
  cycle: number;
  battingTeam: string;
  totalRuns: number;
  totalWickets: number;
  overs: string;
  highlights: string[];
}

export type MatchCategory =
  | 'international'
  | 'league'
  | 'domestic'
  | 'football'
  | 'nba'
  | 'nfl'
  | 'tennis';

export interface RealLiveMatch {
  id: string;
  title: string;
  link: string;
  category?: MatchCategory;
  isLiveNow?: boolean;
  statusText?: string;
  updatedAt: string;
}

export interface RealMatchDetail {
  id: string;
  description: string;
  status: string;
  innings: Array<{
    inningsNumber: number;
    teamName: string;
    runs: number;
    wickets: number;
    overs: string;
    runRate: number;
    target: number | null;
  }>;
  currentBatters: Array<{
    name: string;
    runs: number;
    balls: number;
    fours: number;
    sixes: number;
    strikeRate: string;
  }>;
  currentBowlers: Array<{
    name: string;
    overs: string;
    runsConceded: number;
    wickets: number;
    economy: string;
  }>;
  recentBalls: Array<{
    over: string;
    players: string;
    event: string;
    text: string;
  }>;
}
