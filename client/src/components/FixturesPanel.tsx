import { useEffect, useState } from 'react';
import { BellPlus, Calendar, Trophy } from 'lucide-react';
import { apiFetch } from '../api.ts';

interface FixtureItem {
  id: string;
  title: string;
  category?: string;
  status: string;
  startTime?: string;
  link: string;
}

interface StandingRow {
  pos: number;
  team: string;
  played: number;
  won: number;
  lost: number;
  nrr: string;
  pts: number;
}

export function FixturesPanel() {
  const [upcoming, setUpcoming] = useState<FixtureItem[]>([]);
  const [completed, setCompleted] = useState<FixtureItem[]>([]);
  const [table, setTable] = useState<StandingRow[]>([]);
  const [reminded, setReminded] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([
      apiFetch<{ upcoming: FixtureItem[]; completed: FixtureItem[] }>('/api/fixtures'),
      apiFetch<{ table: StandingRow[] }>('/api/standings'),
    ])
      .then(([fix, st]) => {
        setUpcoming(fix.upcoming || []);
        setCompleted(fix.completed || []);
        setTable(st.table || []);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  async function handleRemind(f: FixtureItem) {
    try {
      await apiFetch('/api/reminders', {
        method: 'POST',
        body: JSON.stringify({ matchId: f.id, matchTitle: f.title, remindAt: f.startTime }),
      });
      setReminded((prev) => ({ ...prev, [f.id]: true }));
    } catch {
      // ignore
    }
  }

  if (loading) {
    return <div className="h-32 animate-pulse rounded-2xl bg-slate-900" />;
  }

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="mb-3 flex items-center gap-2">
          <Calendar className="h-4 w-4 text-emerald-400" />
          <h2 className="text-sm font-bold text-white">Upcoming Schedule &amp; Reminders</h2>
        </div>
        {upcoming.length === 0 ? (
          <p className="text-xs text-slate-400">No upcoming scheduled fixtures right now.</p>
        ) : (
          <div className="space-y-2">
            {upcoming.map((f) => (
              <div
                key={f.id}
                className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="truncate font-semibold text-white">{f.title}</div>
                  <div className="text-[11px] text-slate-400">{f.status}</div>
                </div>
                <button
                  type="button"
                  disabled={reminded[f.id]}
                  onClick={() => void handleRemind(f)}
                  className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                    reminded[f.id]
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'border border-slate-700 bg-slate-900 text-slate-200 hover:border-emerald-500'
                  }`}
                >
                  <BellPlus className="h-3 w-3" />
                  {reminded[f.id] ? 'Reminded' : 'Remind Me'}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {completed.length > 0 && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
          <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-300">
            Recent Results
          </h3>
          <div className="space-y-1.5 text-xs">
            {completed.map((c) => (
              <a
                key={c.id}
                href={c.link}
                target="_blank"
                rel="noreferrer"
                className="block rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-slate-200 hover:border-emerald-500/60"
              >
                {c.title}
              </a>
            ))}
          </div>
        </div>
      )}

      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="mb-3 flex items-center gap-2">
          <Trophy className="h-4 w-4 text-amber-400" />
          <h2 className="text-sm font-bold text-white">Points Table</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400">
                <th className="py-1.5 pr-2 font-medium">#</th>
                <th className="py-1.5 pr-2 font-medium">Team</th>
                <th className="py-1.5 px-2 text-right font-medium">P</th>
                <th className="py-1.5 px-2 text-right font-medium">W</th>
                <th className="py-1.5 px-2 text-right font-medium">L</th>
                <th className="py-1.5 px-2 text-right font-medium">NRR</th>
                <th className="py-1.5 pl-2 text-right font-medium">Pts</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {table.map((row) => (
                <tr key={row.team} className="text-slate-200">
                  <td className="py-1.5 pr-2 text-slate-400">{row.pos}</td>
                  <td className="py-1.5 pr-2 font-bold text-white">{row.team}</td>
                  <td className="py-1.5 px-2 text-right">{row.played}</td>
                  <td className="py-1.5 px-2 text-right text-emerald-400">{row.won}</td>
                  <td className="py-1.5 px-2 text-right text-rose-400">{row.lost}</td>
                  <td className="py-1.5 px-2 text-right text-slate-400">{row.nrr}</td>
                  <td className="py-1.5 pl-2 text-right font-extrabold text-white">{row.pts}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
