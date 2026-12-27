import type { InningsScore } from '../types.ts';
import { MatchCharts } from './MatchCharts.tsx';

interface ScorecardPanelProps {
  scorecard: InningsScore;
  firstInnings?: InningsScore;
  onSelectBatter?: (name: string) => void;
}

export function ScorecardPanel({ scorecard, firstInnings, onSelectBatter }: ScorecardPanelProps) {
  const renderInnings = (inn: InningsScore, label: string) => (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-sm font-semibold text-white">
          {label}: {inn.battingTeam}
        </h3>
        <span className="text-sm font-bold text-emerald-400">
          {inn.runs}/{inn.wickets} ({inn.overs} ov)
        </span>
      </div>

      {inn.batsmen.length === 0 ? (
        <p className="text-xs text-slate-400">No deliveries faced yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400">
                <th className="py-1.5 pr-2 font-medium">Batter</th>
                <th className="py-1.5 px-2 text-right font-medium">R</th>
                <th className="py-1.5 px-2 text-right font-medium">B</th>
                <th className="py-1.5 px-2 text-right font-medium">4s</th>
                <th className="py-1.5 px-2 text-right font-medium">6s</th>
                <th className="py-1.5 pl-2 text-right font-medium">SR</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {inn.batsmen.map((b) => (
                <tr key={b.name} className="text-slate-200">
                  <td className="py-1.5 pr-2">
                    <button
                      type="button"
                      onClick={() => onSelectBatter?.(b.name)}
                      className="text-left font-medium text-white underline-offset-2 hover:text-emerald-400 hover:underline"
                    >
                      {b.name}
                      {!b.out && b.name === inn.striker && (
                        <span className="ml-1 text-emerald-400">*</span>
                      )}
                    </button>
                    <div className="text-[11px] text-slate-400">
                      {b.out ? b.dismissal : 'not out'}
                    </div>
                  </td>
                  <td className="py-1.5 px-2 text-right font-semibold">{b.runs}</td>
                  <td className="py-1.5 px-2 text-right text-slate-400">{b.balls}</td>
                  <td className="py-1.5 px-2 text-right text-slate-400">{b.fours}</td>
                  <td className="py-1.5 px-2 text-right text-slate-400">{b.sixes}</td>
                  <td className="py-1.5 pl-2 text-right text-slate-400">{b.strikeRate}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {inn.bowlers.length > 0 && (
        <div className="mt-4 overflow-x-auto border-t border-slate-800 pt-3">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400">
                <th className="py-1.5 pr-2 font-medium">Bowler</th>
                <th className="py-1.5 px-2 text-right font-medium">O</th>
                <th className="py-1.5 px-2 text-right font-medium">R</th>
                <th className="py-1.5 px-2 text-right font-medium">W</th>
                <th className="py-1.5 pl-2 text-right font-medium">Econ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {inn.bowlers.map((bw) => (
                <tr key={bw.name} className="text-slate-200">
                  <td className="py-1.5 pr-2 font-medium">{bw.name}</td>
                  <td className="py-1.5 px-2 text-right text-slate-400">{bw.overs}</td>
                  <td className="py-1.5 px-2 text-right text-slate-400">{bw.runsConceded}</td>
                  <td className="py-1.5 px-2 text-right font-semibold text-emerald-400">
                    {bw.wickets}
                  </td>
                  <td className="py-1.5 pl-2 text-right text-slate-400">{bw.economy}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );

  return (
    <div className="space-y-4">
      <MatchCharts scorecard={scorecard} firstInnings={firstInnings} />
      {renderInnings(scorecard, `Innings ${scorecard.innings}`)}
      {firstInnings && renderInnings(firstInnings, '1st Innings')}
    </div>
  );
}
