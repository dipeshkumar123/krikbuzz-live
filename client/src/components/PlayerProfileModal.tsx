import { useEffect, useState } from 'react';
import { User as UserIcon, X } from 'lucide-react';
import { apiFetch } from '../api.ts';

interface PlayerProfileModalProps {
  matchId: string;
  playerName: string;
  vsBowler?: string | null;
  realStats?: {
    runs: number;
    balls: number;
    fours: number;
    sixes: number;
    strikeRate: string;
    careerAvg?: string;
    careerSr?: string;
    pvpRuns?: number;
    pvpBalls?: number;
  } | null;
  onClose: () => void;
}

interface PlayerData {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: string;
  h2h: {
    bowler: string;
    runs: number;
    balls: number;
    dismissals: number;
    strikeRate: string;
  } | null;
}

export function PlayerProfileModal({
  matchId,
  playerName,
  vsBowler,
  realStats,
  onClose,
}: PlayerProfileModalProps) {
  const [data, setData] = useState<PlayerData | null>(null);
  const [loading, setLoading] = useState(!realStats);

  useEffect(() => {
    if (realStats) return;
    let cancelled = false;
    setLoading(true);
    const q = vsBowler ? `?vs=${encodeURIComponent(vsBowler)}` : '';
    apiFetch<{ player: PlayerData }>(
      `/api/matches/${encodeURIComponent(matchId)}/players/${encodeURIComponent(playerName)}${q}`
    )
      .then((res) => {
        if (!cancelled) setData(res.player);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [matchId, playerName, vsBowler, realStats]);

  const stats = realStats || data;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="player-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-sm rounded-2xl border border-slate-800 bg-slate-900 p-5 shadow-2xl">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <UserIcon className="h-4 w-4 text-emerald-400" />
            <h2 id="player-modal-title" className="text-base font-bold text-white">
              {playerName}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close player profile"
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {loading ? (
          <div className="h-24 animate-pulse rounded-xl bg-slate-800/70" />
        ) : stats ? (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-4 gap-2 rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-center">
              <div>
                <div className="text-[10px] text-slate-400">Runs</div>
                <div className="text-base font-extrabold text-white">{stats.runs}</div>
              </div>
              <div>
                <div className="text-[10px] text-slate-400">Balls</div>
                <div className="text-base font-bold text-slate-200">{stats.balls}</div>
              </div>
              <div>
                <div className="text-[10px] text-slate-400">4s / 6s</div>
                <div className="text-sm font-bold text-sky-400">
                  {stats.fours}/{stats.sixes}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-400">SR</div>
                <div className="text-sm font-bold text-emerald-400">{stats.strikeRate}</div>
              </div>
            </div>

            {realStats && (realStats.careerAvg || realStats.careerSr) && (
              <div className="rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-slate-300">
                <span className="font-semibold text-white">Career Format:</span> Avg{' '}
                {realStats.careerAvg || '-'} · SR {realStats.careerSr || '-'}
              </div>
            )}

            {realStats && realStats.pvpRuns !== undefined && (
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/20 px-3 py-2 text-emerald-200">
                <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-400">
                  Head-to-Head vs Current Bowler
                </div>
                <div className="mt-0.5 font-semibold">
                  {realStats.pvpRuns} runs off {realStats.pvpBalls ?? 0} balls
                </div>
              </div>
            )}

            {data?.h2h && (
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/20 px-3 py-2 text-emerald-200">
                <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-400">
                  Head-to-Head vs {data.h2h.bowler}
                </div>
                <div className="mt-0.5 font-semibold">
                  {data.h2h.runs} runs off {data.h2h.balls} balls · {data.h2h.dismissals} out(s) · SR{' '}
                  {data.h2h.strikeRate}
                </div>
              </div>
            )}
          </div>
        ) : (
          <p className="text-xs text-slate-400">No player stats available yet.</p>
        )}
      </div>
    </div>
  );
}
