import type { InningsScore } from '../types.ts';

interface MatchChartsProps {
  scorecard: InningsScore;
  firstInnings?: InningsScore;
}

export function MatchCharts({ scorecard, firstInnings }: MatchChartsProps) {
  const overs = scorecard.overBreakdown || [];
  const firstOvers = firstInnings?.overBreakdown || [];
  const partnerships = scorecard.partnerships || [];
  const fow = scorecard.fallOfWickets || [];

  if (overs.length === 0 && firstOvers.length === 0) {
    return null;
  }

  const maxOverRuns = Math.max(
    12,
    ...overs.map((o) => o.runs),
    ...firstOvers.map((o) => o.runs)
  );
  const maxCumRuns = Math.max(
    20,
    ...overs.map((o) => o.cumulativeRuns),
    ...firstOvers.map((o) => o.cumulativeRuns)
  );
  const totalOversSlots = Math.max(5, overs.length, firstOvers.length);

  const buildWormPath = (list: typeof overs, width: number, height: number, pad: number) => {
    if (list.length === 0) return '';
    const pts = [{ x: pad, y: height - pad }];
    for (const o of list) {
      const x = pad + (o.over / totalOversSlots) * (width - pad * 2);
      const y = height - pad - (o.cumulativeRuns / maxCumRuns) * (height - pad * 2);
      pts.push({ x, y });
    }
    return pts.map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  };

  const W = 320;
  const H = 130;
  const PAD = 18;

  return (
    <div className="space-y-4">
      {/* Over-by-Over Runs Bar Chart */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-emerald-400">
          Over-by-Over Runs ({scorecard.battingTeam})
        </h3>
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full overflow-visible" role="img" aria-label="Over by over runs bar chart">
          {overs.map((o, i) => {
            const barW = Math.min(34, (W - PAD * 2) / totalOversSlots - 8);
            const x = PAD + i * ((W - PAD * 2) / totalOversSlots) + 4;
            const barH = (o.runs / maxOverRuns) * (H - PAD * 2);
            const y = H - PAD - barH;
            return (
              <g key={o.over}>
                <rect
                  x={x}
                  y={y}
                  width={barW}
                  height={Math.max(2, barH)}
                  rx={4}
                  fill={o.wickets > 0 ? '#f43f5e' : '#10b981'}
                />
                <text x={x + barW / 2} y={y - 4} textAnchor="middle" fill="#e2e8f0" fontSize="9">
                  {o.runs}
                  {o.wickets > 0 ? ` (${o.wickets}W)` : ''}
                </text>
                <text x={x + barW / 2} y={H - 4} textAnchor="middle" fill="#94a3b8" fontSize="9">
                  Ov {o.over}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Worm Chart */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="mb-2 flex items-center justify-between text-xs">
          <h3 className="font-bold uppercase tracking-wider text-emerald-400">Run Worm</h3>
          <div className="flex items-center gap-3 text-[11px] text-slate-300">
            <span className="flex items-center gap-1">
              <span className="inline-block h-2 w-2 rounded-full bg-emerald-400" />
              {scorecard.battingTeam}
            </span>
            {firstInnings && (
              <span className="flex items-center gap-1">
                <span className="inline-block h-2 w-2 rounded-full bg-sky-400" />
                {firstInnings.battingTeam}
              </span>
            )}
          </div>
        </div>
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Cumulative runs worm chart">
          <line x1={PAD} y1={H - PAD} x2={W - PAD} y2={H - PAD} stroke="#334155" strokeWidth="1" />
          <line x1={PAD} y1={PAD} x2={PAD} y2={H - PAD} stroke="#334155" strokeWidth="1" />
          {firstOvers.length > 0 && (
            <path d={buildWormPath(firstOvers, W, H, PAD)} fill="none" stroke="#38bdf8" strokeWidth="2.5" />
          )}
          <path d={buildWormPath(overs, W, H, PAD)} fill="none" stroke="#10b981" strokeWidth="2.5" />
          {overs
            .filter((o) => o.wickets > 0)
            .map((o) => {
              const x = PAD + (o.over / totalOversSlots) * (W - PAD * 2);
              const y = H - PAD - (o.cumulativeRuns / maxCumRuns) * (H - PAD * 2);
              return <circle key={o.over} cx={x} cy={y} r="3.5" fill="#f43f5e" stroke="#090d16" strokeWidth="1" />;
            })}
        </svg>
      </div>

      {/* Partnerships & Fall of Wickets */}
      {(partnerships.length > 0 || fow.length > 0) && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {partnerships.length > 0 && (
            <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
              <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-emerald-400">
                Partnerships
              </h3>
              <div className="space-y-2 text-xs">
                {partnerships.map((p) => {
                  const maxP = Math.max(10, ...partnerships.map((x) => x.runs));
                  return (
                    <div key={p.wicketNumber}>
                      <div className="flex justify-between text-[11px] text-slate-300">
                        <span className="truncate pr-2">{p.batters}</span>
                        <span className="font-semibold text-white">
                          {p.runs} ({p.balls}b)
                        </span>
                      </div>
                      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-800">
                        <div
                          className="h-full rounded-full bg-emerald-500"
                          style={{ width: `${Math.min(100, (p.runs / maxP) * 100)}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {fow.length > 0 && (
            <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
              <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-rose-400">
                Fall of Wickets
              </h3>
              <div className="space-y-1.5 text-xs">
                {fow.map((f) => (
                  <div key={f.wicket} className="flex items-center justify-between text-slate-300">
                    <span>
                      <strong className="text-white">
                        {f.runs}-{f.wicket}
                      </strong>{' '}
                      ({f.player})
                    </span>
                    <span className="text-[11px] text-slate-400">{f.over} ov</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
