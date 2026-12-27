import type { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import { getBallsForCycle, getMatchInfo } from './matchEngine.js';

export interface QuizQuestion {
  id: string;
  question: string;
  options: string[];
  correctIndex: number;
  fact: string;
}

const QUIZ_BANK: QuizQuestion[] = [
  {
    id: 'q1',
    question: 'Who holds the record for the highest individual score in ODIs (264)?',
    options: ['Virat Kohli', 'Rohit Sharma', 'Sachin Tendulkar', 'Virender Sehwag'],
    correctIndex: 1,
    fact: 'Rohit Sharma scored 264 against Sri Lanka at Eden Gardens in 2014.',
  },
  {
    id: 'q2',
    question: 'Which bowler has taken the most wickets in Men’s T20 Internationals?',
    options: ['Jasprit Bumrah', 'Rashid Khan', 'Tim Southee', 'Lasith Malinga'],
    correctIndex: 1,
    fact: 'Rashid Khan leads the Men’s T20I wicket-takers list.',
  },
  {
    id: 'q3',
    question: 'In cricket, how many legal deliveries make up a standard over?',
    options: ['4', '5', '6', '8'],
    correctIndex: 2,
    fact: 'A standard over consists of 6 legal deliveries (wides and no-balls do not count).',
  },
  {
    id: 'q4',
    question: 'Who hit six sixes in an over in the 2007 ICC T20 World Cup?',
    options: ['MS Dhoni', 'Yuvraj Singh', 'Chris Gayle', 'Kieron Pollard'],
    correctIndex: 1,
    fact: 'Yuvraj Singh hit Stuart Broad for six sixes in Durban in 2007.',
  },
  {
    id: 'q5',
    question: 'Which team won the inaugural ICC Men’s T20 World Cup in 2007?',
    options: ['Pakistan', 'Australia', 'India', 'England'],
    correctIndex: 2,
    fact: 'India defeated Pakistan by 5 runs in the 2007 final in Johannesburg.',
  },
  {
    id: 'q6',
    question: 'What is the maximum number of overs per bowler in a 5-over T5 match?',
    options: ['1', '2', '3', '4'],
    correctIndex: 0,
    fact: 'In a 5-over format, each bowler typically bowls 1 over.',
  },
];

export function getTodayQuizDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export function getDailyQuiz(dateStr = getTodayQuizDate()): {
  date: string;
  questions: Array<{ id: string; question: string; options: string[] }>;
} {
  const daySeed = Number(dateStr.replace(/-/g, '')) % QUIZ_BANK.length;
  const picked: QuizQuestion[] = [];
  for (let i = 0; i < 3; i++) {
    picked.push(QUIZ_BANK[(daySeed + i) % QUIZ_BANK.length]);
  }
  return {
    date: dateStr,
    questions: picked.map((q) => ({ id: q.id, question: q.question, options: q.options })),
  };
}

export function submitDailyQuiz(
  db: DatabaseSync,
  userId: string,
  answers: Record<string, number>,
  dateStr = getTodayQuizDate()
): { score: number; total: number; streak: number; bestStreak: number; bonusPoints: number; results: Array<{ id: string; correct: boolean; fact: string }> } {
  const existing = db
    .prepare('SELECT score, total FROM quiz_attempts WHERE user_id = ? AND quiz_date = ?')
    .get(userId, dateStr) as { score: number; total: number } | undefined;

  const daily = getDailyQuiz(dateStr);
  const results = daily.questions.map((q) => {
    const full = QUIZ_BANK.find((b) => b.id === q.id)!;
    return {
      id: q.id,
      correct: Number(answers[q.id]) === full.correctIndex,
      fact: full.fact,
    };
  });

  if (existing) {
    const st = db
      .prepare('SELECT current_streak, best_streak, bonus_points FROM user_streaks WHERE user_id = ?')
      .get(userId) as { current_streak: number; best_streak: number; bonus_points: number } | undefined;
    return {
      score: existing.score,
      total: existing.total,
      streak: st?.current_streak || 1,
      bestStreak: st?.best_streak || 1,
      bonusPoints: st?.bonus_points || 0,
      results,
    };
  }

  const score = results.filter((r) => r.correct).length;
  const total = results.length;
  const now = new Date().toISOString();

  db.prepare(
    'INSERT INTO quiz_attempts (id, user_id, quiz_date, score, total, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(crypto.randomUUID(), userId, dateStr, score, total, now);

  const prev = db
    .prepare('SELECT current_streak, best_streak, last_quiz_date, bonus_points FROM user_streaks WHERE user_id = ?')
    .get(userId) as
    | { current_streak: number; best_streak: number; last_quiz_date: string | null; bonus_points: number }
    | undefined;

  const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const nextStreak = prev?.last_quiz_date === yesterday ? prev.current_streak + 1 : 1;
  const bestStreak = Math.max(prev?.best_streak || 0, nextStreak);
  const earned = score * 5 + (score === total ? 5 : 0);
  const totalBonus = (prev?.bonus_points || 0) + earned;

  db.prepare(`
    INSERT INTO user_streaks (user_id, current_streak, best_streak, last_quiz_date, bonus_points)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      current_streak = excluded.current_streak,
      best_streak = excluded.best_streak,
      last_quiz_date = excluded.last_quiz_date,
      bonus_points = excluded.bonus_points
  `).run(userId, nextStreak, bestStreak, dateStr, totalBonus);

  return { score, total, streak: nextStreak, bestStreak, bonusPoints: totalBonus, results };
}

export interface FantasyPlayer {
  name: string;
  team: 'IND' | 'AUS';
  role: 'BAT' | 'BOWL' | 'AR' | 'WK';
  credits: number;
}

export const FANTASY_CAP = 45.0;
export const FANTASY_SQUAD_SIZE = 5;

export const FANTASY_PLAYERS: FantasyPlayer[] = [
  { name: 'Rohit Sharma', team: 'IND', role: 'BAT', credits: 9.5 },
  { name: 'Virat Kohli', team: 'IND', role: 'BAT', credits: 10.0 },
  { name: 'Suryakumar Yadav', team: 'IND', role: 'BAT', credits: 9.5 },
  { name: 'Rishabh Pant', team: 'IND', role: 'WK', credits: 8.5 },
  { name: 'Hardik Pandya', team: 'IND', role: 'AR', credits: 9.0 },
  { name: 'Jasprit Bumrah', team: 'IND', role: 'BOWL', credits: 10.0 },
  { name: 'Arshdeep Singh', team: 'IND', role: 'BOWL', credits: 8.0 },
  { name: 'Travis Head', team: 'AUS', role: 'BAT', credits: 9.5 },
  { name: 'Glenn Maxwell', team: 'AUS', role: 'AR', credits: 9.0 },
  { name: 'Pat Cummins', team: 'AUS', role: 'BOWL', credits: 9.0 },
  { name: 'Mitchell Starc', team: 'AUS', role: 'BOWL', credits: 8.5 },
  { name: 'Josh Hazlewood', team: 'AUS', role: 'BOWL', credits: 8.0 },
];

export function computeFantasyScore(
  db: DatabaseSync,
  matchId: string,
  players: string[],
  captain: string,
  viceCaptain: string
): { totalPoints: number; breakdown: Array<{ name: string; points: number }> } {
  const match = getMatchInfo(db, matchId);
  if (!match) return { totalPoints: 0, breakdown: [] };
  const balls = getBallsForCycle(db, matchId, match.cycle);

  const breakdown = players.map((name) => {
    let pts = 0;
    for (const b of balls) {
      if (b.batsman === name) {
        pts += b.runsOffBat;
        if (b.runsOffBat === 4) pts += 1;
        if (b.runsOffBat === 6) pts += 2;
      }
      if (b.bowler === name && b.isWicket && b.wicketType !== 'runout') {
        pts += 25;
      }
    }
    if (name === captain) pts = Math.round(pts * 2);
    else if (name === viceCaptain) pts = Math.round(pts * 1.5);
    return { name, points: pts };
  });

  return {
    totalPoints: breakdown.reduce((s, x) => s + x.points, 0),
    breakdown,
  };
}

export interface RewardItem {
  id: string;
  name: string;
  description: string;
  cost: number;
  sponsor: string;
}

export const REWARDS_CATALOG: RewardItem[] = [
  {
    id: 'badge-golden-bat',
    name: 'Golden Bat Badge',
    description: 'Exclusive profile badge for top match predictors.',
    cost: 15,
    sponsor: 'Krikbuzz Pro',
  },
  {
    id: 'badge-super-fan',
    name: 'Super Fan Flair',
    description: 'Stand out in live match chat and watch parties.',
    cost: 25,
    sponsor: 'Krikbuzz Originals',
  },
  {
    id: 'perk-adfree',
    name: 'VIP Match Pass',
    description: 'Unlocks priority AI insights & sponsor giveaway entry.',
    cost: 50,
    sponsor: 'KrikGear Partner',
  },
];

export function getUserPointsBalance(db: DatabaseSync, userId: string): number {
  const predRow = db
    .prepare('SELECT COALESCE(SUM(points_awarded), 0) AS pts FROM predictions WHERE user_id = ?')
    .get(userId) as { pts: number };
  const ballRow = db
    .prepare('SELECT COALESCE(SUM(points_awarded), 0) AS pts FROM ball_predictions WHERE user_id = ?')
    .get(userId) as { pts: number };
  const quizRow = db
    .prepare('SELECT COALESCE(bonus_points, 0) AS pts FROM user_streaks WHERE user_id = ?')
    .get(userId) as { pts: number } | undefined;
  const spentRow = db
    .prepare('SELECT COALESCE(SUM(cost), 0) AS spent FROM reward_redemptions WHERE user_id = ?')
    .get(userId) as { spent: number };

  return (
    Number(predRow.pts) +
    Number(ballRow.pts) +
    Number(quizRow?.pts || 0) -
    Number(spentRow.spent)
  );
}
