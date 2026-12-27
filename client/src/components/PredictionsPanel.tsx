import { Target } from 'lucide-react';
import type { MatchInfo, PredictionBucket, PredictionItem, User } from '../types.ts';

const BUCKETS: { value: PredictionBucket; label: string; hint: string }[] = [
  { value: '0-5', label: '0–5 runs', hint: 'Tight over' },
  { value: '6-10', label: '6–10 runs', hint: 'Steady scoring' },
  { value: '11+', label: '11+ runs', hint: 'Big over!' },
];

interface PredictionsPanelProps {
  match: MatchInfo | null;
  user: User | null;
  predictions: PredictionItem[];
  predStatus: string | null;
  predError: string | null;
  hasSelectedRealMatch: boolean;
  onSwitchToDemo: () => void;
  onPredict: (overNum: number, bucket: PredictionBucket) => void;
}

export function PredictionsPanel({
  match,
  user,
  predictions,
  predStatus,
  predError,
  hasSelectedRealMatch,
  onSwitchToDemo,
  onPredict,
}: PredictionsPanelProps) {
  const sc = match?.scorecard;
  const nextPredictOver = sc ? sc.currentOver + 1 : 2;
  const canPredictNextOver = match ? nextPredictOver <= match.maxOvers : false;
  const existingPredForNext = predictions.find(
    (p) => match && p.innings === match.currentInnings && p.over === nextPredictOver
  );

  return (
    <div className="space-y-4">
      {hasSelectedRealMatch && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          <span>
            Over predictions run on the live <strong>Demo Sim ({match?.title})</strong>.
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
          Exact bucket = <strong className="text-emerald-400">+10 pts</strong> · Adjacent bucket ={' '}
          <strong className="text-sky-400">+3 pts</strong>. Locked once the over begins.
        </p>

        {predStatus && (
          <div className="mb-3 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
            {predStatus}
          </div>
        )}
        {predError && (
          <div
            role="alert"
            className="mb-3 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300"
          >
            {predError}
          </div>
        )}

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

      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <h3 className="mb-2 text-sm font-bold text-white">Your Predictions</h3>
        {!user ? (
          <p className="text-xs text-slate-400">
            Sign in to place predictions and earn leaderboard points.
          </p>
        ) : predictions.length === 0 ? (
          <p className="text-xs text-slate-400">No predictions placed yet.</p>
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
