import { useState, type FormEvent } from 'react';
import { Shield, RotateCcw, PlusCircle, Clock } from 'lucide-react';
import { apiFetch } from '../api.ts';

interface AdminPanelProps {
  token: string;
  matchId: string;
  slowModeSec: number;
  onRefresh: () => void;
}

export function AdminPanel({ token, matchId, slowModeSec, onRefresh }: AdminPanelProps) {
  const [runsOffBat, setRunsOffBat] = useState(1);
  const [isWicket, setIsWicket] = useState(false);
  const [extraType, setExtraType] = useState<string>('');
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptions, setPollOptions] = useState('IND, AUS');
  const [newTitle, setNewTitle] = useState('');
  const [newTeamA, setNewTeamA] = useState('IND');
  const [newTeamB, setNewTeamB] = useState('ENG');
  const [slowSec, setSlowSec] = useState(slowModeSec);
  const [msg, setMsg] = useState<string | null>(null);

  async function runAction(fn: () => Promise<void>) {
    setMsg(null);
    try {
      await fn();
      onRefresh();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Admin action failed');
    }
  }

  function handleManualBall(e: FormEvent) {
    e.preventDefault();
    void runAction(async () => {
      await apiFetch(
        `/api/matches/${matchId}/balls/manual`,
        {
          method: 'POST',
          body: JSON.stringify({
            runsOffBat,
            isWicket,
            extraType: extraType || null,
            extras: extraType ? 1 : 0,
          }),
        },
        token
      );
      setMsg('Manual ball recorded!');
    });
  }

  function handleCreatePoll(e: FormEvent) {
    e.preventDefault();
    const opts = pollOptions.split(',').map((s) => s.trim()).filter(Boolean);
    void runAction(async () => {
      await apiFetch(
        `/api/matches/${matchId}/polls`,
        { method: 'POST', body: JSON.stringify({ question: pollQuestion, options: opts }) },
        token
      );
      setPollQuestion('');
      setMsg('Poll launched!');
    });
  }

  function handleCreateMatch(e: FormEvent) {
    e.preventDefault();
    void runAction(async () => {
      await apiFetch(
        '/api/matches',
        { method: 'POST', body: JSON.stringify({ title: newTitle, teamA: newTeamA, teamB: newTeamB }) },
        token
      );
      setNewTitle('');
      setMsg('New match created!');
    });
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4">
        <div className="flex items-center gap-2 text-sm font-bold text-amber-300">
          <Shield className="h-4 w-4" />
          Admin Match &amp; Moderation Controls
        </div>
        <button
          type="button"
          onClick={() =>
            void runAction(async () => {
              await apiFetch(`/api/matches/${matchId}/reset`, { method: 'POST' }, token);
              setMsg('Match reset to new cycle!');
            })
          }
          className="inline-flex items-center gap-1 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-amber-400"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Reset Match
        </button>
      </div>

      {msg && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
          {msg}
        </div>
      )}

      {/* Manual Ball Entry */}
      <form onSubmit={handleManualBall} className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <h3 className="text-xs font-bold uppercase tracking-wider text-white">Manual Ball Entry</h3>
        <div className="grid grid-cols-3 gap-2 text-xs">
          <div>
            <label className="mb-1 block text-[11px] text-slate-400">Runs off bat</label>
            <select
              value={runsOffBat}
              onChange={(e) => setRunsOffBat(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-white"
            >
              {[0, 1, 2, 3, 4, 6].map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-[11px] text-slate-400">Extra</label>
            <select
              value={extraType}
              onChange={(e) => setExtraType(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-white"
            >
              <option value="">None</option>
              <option value="wide">Wide</option>
              <option value="noball">No Ball</option>
            </select>
          </div>
          <label className="flex items-end gap-2 pb-1.5 text-slate-200">
            <input
              type="checkbox"
              checked={isWicket}
              onChange={(e) => setIsWicket(e.target.checked)}
              className="h-4 w-4 accent-rose-500"
            />
            Wicket
          </label>
        </div>
        <button
          type="submit"
          className="rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
        >
          Record Ball
        </button>
      </form>

      {/* Slow Mode & Poll */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-2 rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-center gap-1.5 text-xs font-bold uppercase text-white">
            <Clock className="h-3.5 w-3.5 text-emerald-400" />
            Chat Slow Mode
          </div>
          <div className="flex gap-2">
            <select
              value={slowSec}
              onChange={(e) => setSlowSec(Number(e.target.value))}
              className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-white"
            >
              <option value={0}>Off (0s)</option>
              <option value={5}>5 seconds</option>
              <option value={10}>10 seconds</option>
              <option value={30}>30 seconds</option>
            </select>
            <button
              type="button"
              onClick={() =>
                void runAction(async () => {
                  await apiFetch(
                    `/api/matches/${matchId}/slow-mode`,
                    { method: 'POST', body: JSON.stringify({ seconds: slowSec }) },
                    token
                  );
                  setMsg(`Slow mode set to ${slowSec}s`);
                })
              }
              className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-700"
            >
              Apply
            </button>
          </div>
        </div>

        <form onSubmit={handleCreatePoll} className="space-y-2 rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
          <h3 className="text-xs font-bold uppercase text-white">Create Fan Poll</h3>
          <input
            type="text"
            required
            value={pollQuestion}
            onChange={(e) => setPollQuestion(e.target.value)}
            placeholder="Who wins from here?"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
          />
          <input
            type="text"
            required
            value={pollOptions}
            onChange={(e) => setPollOptions(e.target.value)}
            placeholder="Option 1, Option 2"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
          />
          <button
            type="submit"
            className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
          >
            Launch Poll
          </button>
        </form>
      </div>

      {/* Create Match */}
      <form onSubmit={handleCreateMatch} className="space-y-2 rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="flex items-center gap-1.5 text-xs font-bold uppercase text-white">
          <PlusCircle className="h-3.5 w-3.5 text-emerald-400" />
          Create Match
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <input
            type="text"
            required
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="IND vs ENG · T5"
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
          />
          <input
            type="text"
            required
            value={newTeamA}
            onChange={(e) => setNewTeamA(e.target.value)}
            placeholder="IND"
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
          />
          <input
            type="text"
            required
            value={newTeamB}
            onChange={(e) => setNewTeamB(e.target.value)}
            placeholder="ENG"
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
          />
        </div>
        <button
          type="submit"
          className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-700"
        >
          Create Match
        </button>
      </form>
    </div>
  );
}
