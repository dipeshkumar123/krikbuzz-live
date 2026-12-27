import { Activity, Bot, Mic, MicOff } from 'lucide-react';

export interface AskHistoryItem {
  q: string;
  a: string;
  source?: string;
  followUps?: string[];
}

interface AskAiPanelProps {
  askInput: string;
  askHistory: AskHistoryItem[];
  asking: boolean;
  listening: boolean;
  onInputChange: (val: string) => void;
  onAsk: (q: string) => void;
  onVoiceAsk: () => void;
}

export function AskAiPanel({
  askInput,
  askHistory,
  asking,
  listening,
  onInputChange,
  onAsk,
  onVoiceAsk,
}: AskAiPanelProps) {
  return (
    <div className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
      <div className="flex items-center gap-2">
        <Bot className="h-4 w-4 text-emerald-400" />
        <h2 className="text-sm font-bold text-white">Ask the Match (Grounded AI)</h2>
      </div>
      <p className="text-xs text-slate-400">
        Answers strictly from live match &amp; stored ball-by-ball data. Never invents stats.
      </p>

      <div className="flex flex-wrap gap-1.5">
        {[
          'Who is the top scorer?',
          'Who is the best bowler?',
          'What is the current run rate?',
          'Why did the last over cost so much?',
        ].map((q) => (
          <button
            key={q}
            type="button"
            onClick={() => onAsk(q)}
            className="rounded-full border border-slate-700 bg-slate-950 px-2.5 py-1 text-[11px] text-slate-300 hover:border-emerald-500 hover:text-white"
          >
            {q}
          </button>
        ))}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          onAsk(askInput);
        }}
        className="flex gap-2"
      >
        <input
          type="text"
          maxLength={300}
          value={askInput}
          onChange={(e) => onInputChange(e.target.value)}
          placeholder="Ask about scores, batters, bowlers, why an over cost runs..."
          className="flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
        />
        <button
          type="button"
          onClick={onVoiceAsk}
          aria-label="Voice ask the match"
          title="Voice Ask"
          className={`rounded-xl border px-3 py-2 transition ${
            listening
              ? 'border-rose-500 bg-rose-500/20 text-rose-300'
              : 'border-slate-700 text-slate-300 hover:border-emerald-500'
          }`}
        >
          {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
        </button>
        <button
          type="submit"
          disabled={asking}
          className="inline-flex items-center gap-1 rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
        >
          <Activity className="h-3.5 w-3.5" />
          {asking ? 'Thinking...' : 'Ask'}
        </button>
      </form>

      <div className="space-y-2.5">
        {askHistory.map((item, i) => (
          <div key={i} className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-xs">
            <div className="font-semibold text-emerald-400">Q: {item.q}</div>
            <div className="mt-1 whitespace-pre-line leading-relaxed text-slate-200">{item.a}</div>
            {item.source && (
              <div className="mt-1.5 text-[10px] text-slate-500">Source: {item.source}</div>
            )}
            {item.followUps && item.followUps.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1">
                {item.followUps.map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => onAsk(f)}
                    className="rounded-full border border-slate-800 bg-slate-900 px-2 py-0.5 text-[10px] text-slate-300 hover:border-emerald-500 hover:text-white"
                  >
                    {f}
                  </button>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
