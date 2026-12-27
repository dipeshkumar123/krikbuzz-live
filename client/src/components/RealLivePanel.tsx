import { Star } from 'lucide-react';
import type { MatchCategory, RealLiveMatch } from '../types.ts';

export type CategoryFilter = 'all' | 'mine' | MatchCategory;

interface RealLivePanelProps {
  matches: RealLiveMatch[];
  source: string;
  updatedAt: string;
  loading: boolean;
  category: CategoryFilter;
  selectedMatch: RealLiveMatch | null;
  followedTeams: string[];
  onToggleFollowTeam: (team: string) => void;
  onCategoryChange: (cat: CategoryFilter) => void;
  onSelectMatch: (match: RealLiveMatch | null) => void;
  onRefresh: () => void;
}

export function RealLivePanel({
  matches,
  source,
  updatedAt,
  loading,
  category,
  selectedMatch,
  followedTeams,
  onToggleFollowTeam,
  onCategoryChange,
  onSelectMatch,
  onRefresh,
}: RealLivePanelProps) {
  const count = (cat: MatchCategory) =>
    matches.filter((m) => (m.category || 'domestic') === cat).length;

  const isFollowedMatch = (title: string) =>
    followedTeams.some((t) => title.toLowerCase().includes(t.toLowerCase()));

  const myMatchesCount = matches.filter((m) => isFollowedMatch(m.title)).length;

  return (
    <section
      aria-label="Real-time live scores"
      className="mb-4 rounded-2xl border border-emerald-500/30 bg-gradient-to-br from-emerald-950/40 via-slate-900/90 to-slate-900 p-3.5 shadow-lg"
    >
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="relative flex h-2.5 w-2.5">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
            <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-500" />
          </span>
          <span className="text-xs font-bold uppercase tracking-wider text-emerald-300">
            Real Live Matches
          </span>
          <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
            {source || 'Live Feed'}
          </span>
        </div>
        <div className="flex items-center gap-2 text-[11px] text-slate-400">
          {updatedAt && (
            <span>
              Updated{' '}
              {new Date(updatedAt).toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              })}
            </span>
          )}
          <button
            type="button"
            onClick={onRefresh}
            className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-semibold text-emerald-300 transition hover:bg-emerald-500/20"
          >
            Refresh
          </button>
        </div>
      </div>

      {matches.length > 0 && (
        <div className="mb-2.5 flex flex-wrap gap-1.5">
          {(
            [
              { id: 'all', label: `All (${matches.length})` },
              { id: 'mine', label: `My Matches (${myMatchesCount})` },
              { id: 'international', label: `International (${count('international')})` },
              { id: 'league', label: `Leagues & Local (${count('league')})` },
              { id: 'domestic', label: `Domestic (${count('domestic')})` },
              { id: 'football', label: `Football (${count('football')})` },
              { id: 'nba', label: `NBA (${count('nba')})` },
              { id: 'nfl', label: `NFL (${count('nfl')})` },
              { id: 'tennis', label: `Tennis (${count('tennis')})` },
            ] as const
          ).map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => onCategoryChange(cat.id)}
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold transition ${
                category === cat.id
                  ? 'bg-emerald-500 text-slate-950'
                  : 'border border-slate-700 bg-slate-950/70 text-slate-300 hover:border-emerald-500/50'
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>
      )}

      {loading && matches.length === 0 ? (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div className="h-14 animate-pulse rounded-xl bg-slate-800/60" />
          <div className="h-14 animate-pulse rounded-xl bg-slate-800/60" />
        </div>
      ) : matches.length === 0 ? (
        <p className="text-xs text-slate-400">
          No live matches returned right now. Tap Refresh to check again.
        </p>
      ) : (
        <div className="grid max-h-64 grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
          {matches
            .filter((rm) => {
              if (category === 'all') return true;
              if (category === 'mine') return isFollowedMatch(rm.title);
              return (rm.category || 'domestic') === category;
            })
            .map((rm) => {
              const isSelected = selectedMatch?.id === rm.id;
              const parts = rm.title.split(/\s+v\s+/i);
              const firstTeam = (parts[0] || '').replace(/\d+\/\d+.*|\*/g, '').trim();
              const followed = isFollowedMatch(rm.title);
              return (
                <div
                  key={rm.id}
                  className={`flex flex-col justify-between rounded-xl border p-2.5 text-left transition ${
                    isSelected
                      ? 'border-emerald-400 bg-emerald-500/15'
                      : 'border-slate-700/80 bg-slate-950/70 hover:border-emerald-500/60 hover:bg-slate-900'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectMatch(isSelected ? null : rm)}
                    className="w-full text-left"
                  >
                    {parts.length === 2 ? (
                      <div className="space-y-1 text-xs">
                        <div className="font-semibold text-white">{parts[0].trim()}</div>
                        <div className="text-slate-300">{parts[1].trim()}</div>
                      </div>
                    ) : (
                      <div className="text-xs font-semibold text-white">{rm.title}</div>
                    )}
                  </button>
                  <div className="mt-1.5 flex items-center justify-between text-[10px]">
                    <span className="uppercase tracking-wide text-slate-400">
                      {rm.statusText
                        ? rm.statusText
                        : rm.category === 'international'
                        ? 'International'
                        : rm.category === 'league'
                        ? 'League / Local'
                        : 'Domestic'}
                    </span>
                    <div className="flex items-center gap-2">
                      {firstTeam && (
                        <button
                          type="button"
                          onClick={() => onToggleFollowTeam(firstTeam)}
                          aria-label={`Follow ${firstTeam}`}
                          title={followed ? `Unfollow ${firstTeam}` : `Follow ${firstTeam}`}
                          className={`rounded p-0.5 transition ${
                            followed ? 'text-amber-400' : 'text-slate-500 hover:text-amber-300'
                          }`}
                        >
                          <Star className="h-3.5 w-3.5" fill={followed ? 'currentColor' : 'none'} />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onSelectMatch(isSelected ? null : rm)}
                        className="text-emerald-400"
                      >
                        {isSelected ? 'Selected' : 'Details →'}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
        </div>
      )}
    </section>
  );
}
