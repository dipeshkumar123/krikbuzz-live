import { useState, type FormEvent } from 'react';
import { Target, Zap, Users } from 'lucide-react';
import type {
  BallPredictionItem,
  BallPredictionOutcome,
  LeagueItem,
  MatchInfo,
  PredictionBucket,
  PredictionItem,
  User,
} from '../types.ts';

const BUCKETS: { value: PredictionBucket; label: string; hint: string }[] = [
  { value: '0-5', label: '0–5 runs', hint: 'Tight over' },
  { value: '6-10', label: '6–10 runs', hint: 'Steady scoring' },
  { value: '11+', label: '11+ runs', hint: 'Big over!' },
];

const BALL_OUTCOMES: { value: BallPredictionOutcome; label: string }[] = [
  { value: 'dot', label: 'Dot' },
  { value: '1', label: '1' },
  { value: '2', label: '2/3' },
  { value: '4', label: 'FOUR' },
  { value: '6', label: 'SIX' },
  { value: 'wicket', label: 'WICKET' },
];

interface PredictionsPanelProps {
  match: MatchInfo | null;
  user: User | null;
  predictions: PredictionItem[];
  ballPredictions: BallPredictionItem[];
  leagues: LeagueItem[];
  predStatus: string | null;
  predError: string | null;
  hasSelectedRealMatch: boolean;
  onSwitchToDemo: () => void;
  onPredict: (overNum: number, bucket: PredictionBucket) => void;
  onPredictBall: (outcome: BallPredictionOutcome) => void;
  onCreateLeague: (name: string) => void;
  onJoinLeague: (code: string) => void;
}

export function PredictionsPanel({
  match,
  user,
  predictions,
  ballPredictions,
  leagues,
  predStatus,
  predError,
  hasSelectedRealMatch,
  onSwitchToDemo,
  onPredict,
  onPredictBall,
  onCreateLeague,
  onJoinLeague,
}: PredictionsPanelProps) {
  const [leagueName, setLeagueName] = useState('');
  const [leagueCode, setLeagueCode] = useState('');

  const sc = match?.scorecard;
  const nextPredictOver = sc ? sc.currentOver + 1 : 2;
  const canPredictNextOver = match ? nextPredictOver <= match.maxOvers : false;
  const existingPredForNext = predictions.find(
    (p) => match && p.innings === match.currentInnings && p.over === nextPredictOver
  );
  const nextBallSeq = match ? match.latestSeq + 1 : 1;
  const existingBallPred = ballPredictions.find((bp) => bp.targetSeq === nextBallSeq);

  function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (leagueName.trim()) {
      onCreateLeague(leagueName.trim());
      setLeagueName('');
    }
  }

  function handleJoin(e: FormEvent) {
    e.preventDefault();
    if (leagueCode.trim()) {
      onJoinLeague(leagueCode.trim());
      setLeagueCode('');
    }
  }

  return (
    <div className="space-y-4">
      {hasSelectedRealMatch && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          <span>
            Predictions &amp; Beat-the-Bot run on the live <strong>Demo Sim ({match?.title})</strong>.
          </span>
          <button
            type="button"
            onClick={onSwitchToDemo}
            className="rounded-lg bg-amber-500 px-2.5 py-1 text-[11px] font-bold text-slate-950 hover:bg-amber-400"
          >
            Switch to Demo Sim
          </button>
        </div>
      )}

      {predStatus && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
          {predStatus}
        </div>
      )}
      {predError && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300"
        >
          {predError}
        </div>
      )}

      {/* Next-Ball Market */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Zap className="h-4 w-4 text-amber-400" />
            <h2 className="text-sm font-bold text-white">Next Ball Market (Ball #{nextBallSeq})</h2>
          </div>
          <span className="text-[11px] text-emerald-400">+5 pts exact</span>
        </div>
        {existingBallPred ? (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
            Locked <strong>{existingBallPred.outcome.toUpperCase()}</strong> for Ball #{nextBallSeq}.
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
            {BALL_OUTCOMES.map((o) => (
              <button
                key={o.value}
                type="button"
                onClick={() => onPredictBall(o.value)}
                className={`rounded-xl border border-slate-700 bg-slate-950 py-2 text-xs font-bold transition hover:border-emerald-500 ${
                  o.value === 'wicket'
                    ? 'text-rose-400'
                    : o.value === '6'
                    ? 'text-emerald-400'
                    : o.value === '4'
                    ? 'text-sky-400'
                    : 'text-white'
                }`}
              >
                {o.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Over Prediction */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="mb-2 flex items-center gap-2">
          <Target className="h-4 w-4 text-emerald-400" />
          <h2 className="text-sm font-bold text-white">
            {canPredictNextOver
              ? `Predict Over ${nextPredictOver} (Innings ${match?.currentInnings})`
              : 'Final Over in Progress'}
          </h2>
        </div>
        <p className="mb-3 text-xs text-slate-400">
          Exact bucket = <strong className="text-emerald-400">+10 pts</strong> · Adjacent ={' '}
          <strong className="text-sky-400">+3 pts</strong>. Locked once the over begins.
        </p>

        {canPredictNextOver ? (
          existingPredForNext ? (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200">
              You predicted <strong>{existingPredForNext.bucket} runs</strong> for Over{' '}
              {nextPredictOver}. Results lock in when the over finishes!
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-2">
              {BUCKETS.map((b) => (
                <button
                  key={b.value}
                  type="button"
                  onClick={() => onPredict(nextPredictOver, b.value)}
                  className="rounded-xl border border-slate-700 bg-slate-950 p-3 text-center transition hover:border-emerald-500 hover:bg-slate-900"
                >
                  <div className="text-sm font-bold text-white">{b.label}</div>
                  <div className="mt-0.5 text-[11px] text-slate-400">{b.hint}</div>
                </button>
              ))}
            </div>
          )
        ) : (
          <p className="text-xs text-slate-400">
            Wait for the next innings to start to place new over predictions.
          </p>
        )}
      </div>

      {/* Private Leagues */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="mb-2 flex items-center gap-2">
          <Users className="h-4 w-4 text-sky-400" />
          <h3 className="text-sm font-bold text-white">Private Friend Leagues</h3>
        </div>
        {!user ? (
          <p className="text-xs text-slate-400">Sign in to create or join a private league.</p>
        ) : (
          <div className="space-y-3">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <form onSubmit={handleCreate} className="flex gap-1.5">
                <input
                  type="text"
                  value={leagueName}
                  onChange={(e) => setLeagueName(e.target.value)}
                  placeholder="New league name..."
                  className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
                />
                <button
                  type="submit"
                  className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950"
                >
                  Create
                </button>
              </form>
              <form onSubmit={handleJoin} className="flex gap-1.5">
                <input
                  type="text"
                  value={leagueCode}
                  onChange={(e) => setLeagueCode(e.target.value)}
                  placeholder="Invite code..."
                  className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs uppercase text-white"
                />
                <button
                  type="submit"
                  className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white"
                >
                  Join
                </button>
              </form>
            </div>
            {leagues.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {leagues.map((l) => (
                  <span
                    key={l.id}
                    className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-200"
                  >
                    <strong>{l.name}</strong> · Code: <code className="text-emerald-400">{l.code}</code>
                  </span>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* History */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <h3 className="mb-2 text-sm font-bold text-white">Your Over Predictions</h3>
        {!user ? (
          <p className="text-xs text-slate-400">
            Sign in to place predictions and earn leaderboard points.
          </p>
        ) : predictions.length === 0 ? (
          <p className="text-xs text-slate-400">No over predictions placed yet.</p>
        ) : (
          <div className="space-y-2">
            {predictions.map((p) => (
              <div
                key={p.id}
                className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs"
              >
                <span>
                  Inn {p.innings} · Over {p.over} · <strong className="text-white">{p.bucket}</strong>
                </span>
                <span
                  className={`font-bold ${
                    p.pointsAwarded === 10
                      ? 'text-emerald-400'
                      : p.pointsAwarded === 3
                      ? 'text-sky-400'
                      : p.pointsAwarded === 0
                      ? 'text-slate-500'
                      : 'text-amber-300'
                  }`}
                >
                  {p.pointsAwarded === null ? 'Pending' : `+${p.pointsAwarded} pts`}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
