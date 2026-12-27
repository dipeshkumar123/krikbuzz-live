import { useCallback, useEffect, useState } from 'react';
import { Award, Brain, Gift, ShieldCheck } from 'lucide-react';
import { apiFetch } from '../api.ts';
import type { User } from '../types.ts';

interface QuizQuestion {
  id: string;
  question: string;
  options: string[];
}

interface FantasyPlayer {
  name: string;
  team: 'IND' | 'AUS';
  role: 'BAT' | 'BOWL' | 'AR' | 'WK';
  credits: number;
}

interface FantasyTeam {
  players: string[];
  captain: string;
  viceCaptain: string;
  totalCredits: number;
  totalPoints: number;
  breakdown: Array<{ name: string; points: number }>;
}

interface RewardItem {
  id: string;
  name: string;
  description: string;
  cost: number;
  sponsor: string;
}

interface FantasyQuizPanelProps {
  token: string | null;
  user: User | null;
  onRequireAuth: () => void;
}

export function FantasyQuizPanel({ token, user, onRequireAuth }: FantasyQuizPanelProps) {
  // Quiz
  const [quizDate, setQuizDate] = useState('');
  const [questions, setQuestions] = useState<QuizQuestion[]>([]);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [quizResult, setQuizResult] = useState<{
    score: number;
    total: number;
    streak: number;
    bestStreak: number;
    results: Array<{ id: string; correct: boolean; fact: string }>;
  } | null>(null);

  // Fantasy
  const [players, setPlayers] = useState<FantasyPlayer[]>([]);
  const [salaryCap, setSalaryCap] = useState(45);
  const [squadSize, setSquadSize] = useState(5);
  const [selected, setSelected] = useState<string[]>([]);
  const [captain, setCaptain] = useState('');
  const [viceCaptain, setViceCaptain] = useState('');
  const [savedTeam, setSavedTeam] = useState<FantasyTeam | null>(null);
  const [fantasyMsg, setFantasyMsg] = useState<string | null>(null);

  // Rewards
  const [balance, setBalance] = useState(0);
  const [catalog, setCatalog] = useState<RewardItem[]>([]);
  const [rewardMsg, setRewardMsg] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [qData, fData, rData] = await Promise.all([
        apiFetch<{ date: string; questions: QuizQuestion[] }>('/api/quiz/today'),
        apiFetch<{ salaryCap: number; squadSize: number; players: FantasyPlayer[] }>('/api/fantasy/players'),
        apiFetch<{ catalog: RewardItem[] }>('/api/rewards'),
      ]);
      setQuizDate(qData.date);
      setQuestions(qData.questions);
      setSalaryCap(fData.salaryCap);
      setSquadSize(fData.squadSize);
      setPlayers(fData.players);
      setCatalog(rData.catalog);

      if (token) {
        const [myTeam, myRewards] = await Promise.all([
          apiFetch<{ team: FantasyTeam | null }>('/api/fantasy/team?matchId=demo', {}, token),
          apiFetch<{ balance: number }>('/api/rewards/me', {}, token),
        ]);
        if (myTeam.team) {
          setSavedTeam(myTeam.team);
          setSelected(myTeam.team.players);
          setCaptain(myTeam.team.captain);
          setViceCaptain(myTeam.team.viceCaptain);
        }
        setBalance(myRewards.balance);
      }
    } catch {
      // ignore
    }
  }, [token]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const usedCredits = selected.reduce(
    (s, name) => s + (players.find((p) => p.name === name)?.credits || 0),
    0
  );

  async function handleSubmitQuiz() {
    if (!token) {
      onRequireAuth();
      return;
    }
    try {
      const res = await apiFetch<NonNullable<typeof quizResult>>(
        '/api/quiz/submit',
        { method: 'POST', body: JSON.stringify({ answers }) },
        token
      );
      setQuizResult(res);
      void loadAll();
    } catch {
      // ignore
    }
  }

  function togglePlayer(name: string) {
    setFantasyMsg(null);
    if (selected.includes(name)) {
      const next = selected.filter((p) => p !== name);
      setSelected(next);
      if (captain === name) setCaptain(next[0] || '');
      if (viceCaptain === name) setViceCaptain(next[1] || '');
    } else if (selected.length < squadSize) {
      const next = [...selected, name];
      setSelected(next);
      if (!captain) setCaptain(name);
      else if (!viceCaptain && captain !== name) setViceCaptain(name);
    }
  }

  async function handleSaveFantasy() {
    if (!token) {
      onRequireAuth();
      return;
    }
    setFantasyMsg(null);
    try {
      const res = await apiFetch<{ team: FantasyTeam }>(
        '/api/fantasy/team',
        {
          method: 'POST',
          body: JSON.stringify({ matchId: 'demo', players: selected, captain, viceCaptain }),
        },
        token
      );
      setSavedTeam(res.team);
      setFantasyMsg('Fantasy squad saved!');
    } catch (err) {
      setFantasyMsg(err instanceof Error ? err.message : 'Failed to save team');
    }
  }

  async function handleRedeem(rewardId: string) {
    if (!token) {
      onRequireAuth();
      return;
    }
    setRewardMsg(null);
    try {
      const res = await apiFetch<{ redeemed: RewardItem; balance: number }>(
        '/api/rewards/redeem',
        { method: 'POST', body: JSON.stringify({ rewardId }) },
        token
      );
      setBalance(res.balance);
      setRewardMsg(`Redeemed "${res.redeemed.name}"!`);
    } catch (err) {
      setRewardMsg(err instanceof Error ? err.message : 'Could not redeem');
    }
  }

  return (
    <div className="space-y-5">
      {/* Daily Quiz & Streaks */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Brain className="h-4 w-4 text-emerald-400" />
            <h2 className="text-sm font-bold text-white">Daily Cricket Quiz ({quizDate})</h2>
          </div>
          {quizResult && (
            <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-bold text-amber-300">
              🔥 Streak: {quizResult.streak}d (Best {quizResult.bestStreak}d)
            </span>
          )}
        </div>

        <div className="space-y-3">
          {questions.map((q, qi) => (
            <div key={q.id} className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-xs">
              <div className="mb-2 font-semibold text-white">
                {qi + 1}. {q.question}
              </div>
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {q.options.map((opt, oi) => (
                  <button
                    key={oi}
                    type="button"
                    onClick={() => setAnswers((prev) => ({ ...prev, [q.id]: oi }))}
                    className={`rounded-lg border px-2.5 py-1.5 text-left transition ${
                      answers[q.id] === oi
                        ? 'border-emerald-400 bg-emerald-500/15 text-emerald-200'
                        : 'border-slate-800 bg-slate-900 text-slate-300 hover:border-slate-600'
                    }`}
                  >
                    {opt}
                  </button>
                ))}
              </div>
              {quizResult && (
                <div className="mt-2 text-[11px] text-slate-400">
                  {quizResult.results.find((r) => r.id === q.id)?.correct ? '✅ ' : '❌ '}
                  {quizResult.results.find((r) => r.id === q.id)?.fact}
                </div>
              )}
            </div>
          ))}
        </div>

        <button
          type="button"
          onClick={() => void handleSubmitQuiz()}
          className="mt-3 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
        >
          {quizResult ? `Scored ${quizResult.score}/${quizResult.total}` : 'Submit Daily Quiz (+5 pts/ans)'}
        </button>
      </div>

      {/* Fantasy Cricket with Salary Cap */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-sky-400" />
            <h2 className="text-sm font-bold text-white">
              Fantasy T5 Squad ({selected.length}/{squadSize})
            </h2>
          </div>
          <span
            className={`text-xs font-bold ${
              usedCredits > salaryCap ? 'text-rose-400' : 'text-emerald-400'
            }`}
          >
            Credits: {usedCredits.toFixed(1)} / {salaryCap.toFixed(1)} Cr
          </span>
        </div>

        {savedTeam && (
          <div className="mb-3 rounded-xl border border-sky-500/30 bg-sky-950/20 px-3 py-2 text-xs text-sky-200">
            Live Fantasy Points: <strong className="text-white">{savedTeam.totalPoints} pts</strong> (C:{' '}
            {savedTeam.captain} 2x, VC: {savedTeam.viceCaptain} 1.5x)
          </div>
        )}

        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          {players.map((p) => {
            const isPicked = selected.includes(p.name);
            return (
              <button
                key={p.name}
                type="button"
                onClick={() => togglePlayer(p.name)}
                className={`flex items-center justify-between rounded-xl border px-3 py-2 text-xs transition ${
                  isPicked
                    ? 'border-emerald-400 bg-emerald-500/15 text-white'
                    : 'border-slate-800 bg-slate-950/70 text-slate-300 hover:border-slate-600'
                }`}
              >
                <span>
                  <strong>{p.name}</strong>{' '}
                  <span className="text-[10px] text-slate-400">
                    ({p.team} · {p.role})
                  </span>
                </span>
                <span className="font-bold text-amber-300">{p.credits} Cr</span>
              </button>
            );
          })}
        </div>

        {selected.length >= 2 && (
          <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
            <div>
              <label className="mb-1 block text-[11px] text-slate-400">Captain (2x)</label>
              <select
                value={captain}
                onChange={(e) => setCaptain(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-white"
              >
                {selected.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-slate-400">Vice-Captain (1.5x)</label>
              <select
                value={viceCaptain}
                onChange={(e) => setViceCaptain(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-white"
              >
                {selected.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}

        {fantasyMsg && <p className="mt-2 text-xs text-emerald-300">{fantasyMsg}</p>}

        <button
          type="button"
          onClick={() => void handleSaveFantasy()}
          className="mt-3 rounded-xl bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400"
        >
          Save Fantasy Squad
        </button>
      </div>

      {/* Sponsor & Rewards Shop */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Gift className="h-4 w-4 text-amber-400" />
            <h2 className="text-sm font-bold text-white">Sponsor &amp; Rewards Shop</h2>
          </div>
          <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-400">
            <Award className="h-3.5 w-3.5" />
            {user ? `${balance} pts` : 'Sign in'}
          </span>
        </div>

        {rewardMsg && (
          <div className="mb-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs text-emerald-300">
            {rewardMsg}
          </div>
        )}

        <div className="space-y-2">
          {catalog.map((r) => (
            <div
              key={r.id}
              className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs"
            >
              <div>
                <div className="font-semibold text-white">
                  {r.name}{' '}
                  <span className="ml-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-[9px] text-amber-300">
                    {r.sponsor}
                  </span>
                </div>
                <div className="text-[11px] text-slate-400">{r.description}</div>
              </div>
              <button
                type="button"
                onClick={() => void handleRedeem(r.id)}
                className="shrink-0 rounded-lg bg-amber-500 px-2.5 py-1 text-[11px] font-bold text-slate-950 hover:bg-amber-400"
              >
                {r.cost} pts
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
