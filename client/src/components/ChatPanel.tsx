import type { FormEvent } from 'react';
import { MessageSquare, Send } from 'lucide-react';
import type { ChatMessage, User } from '../types.ts';

interface ChatPanelProps {
  messages: ChatMessage[];
  chatText: string;
  chatError: string | null;
  sending: boolean;
  user: User | null;
  onTextChange: (text: string) => void;
  onSubmit: (e: FormEvent) => void;
}

export function ChatPanel({
  messages,
  chatText,
  chatError,
  sending,
  user,
  onTextChange,
  onSubmit,
}: ChatPanelProps) {
  return (
    <div className="flex flex-col rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <MessageSquare className="h-4 w-4 text-emerald-400" />
          <h2 className="text-sm font-bold text-white">Live Fan Chat</h2>
        </div>
        <span className="text-[11px] text-slate-400">AI moderated · 5 msg / 10s</span>
      </div>

      <div className="mb-3 h-72 space-y-2 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950/70 p-3">
        {messages.length === 0 ? (
          <p className="text-center text-xs text-slate-500">No messages yet. Start cheering!</p>
        ) : (
          messages.map((m) => (
            <div key={m.id} className="text-xs">
              <span className="font-semibold text-emerald-400">{m.userName}</span>
              {m.userRole === 'admin' && (
                <span className="ml-1 rounded bg-amber-500/20 px-1 text-[10px] text-amber-300">
                  ADMIN
                </span>
              )}
              <span className="mx-1.5 text-slate-600">·</span>
              <span className="text-slate-200">{m.text}</span>
            </div>
          ))
        )}
      </div>

      {chatError && (
        <div
          role="alert"
          className="mb-2 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-300"
        >
          {chatError}
        </div>
      )}

      <form onSubmit={onSubmit} className="flex gap-2">
        <input
          type="text"
          maxLength={300}
          value={chatText}
          onChange={(e) => onTextChange(e.target.value)}
          placeholder={user ? 'Cheer for your team...' : 'Sign in to join fan chat'}
          className="flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
        />
        <button
          type="submit"
          disabled={sending}
          aria-label="Send chat message"
          className="inline-flex items-center gap-1 rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
        >
          <Send className="h-3.5 w-3.5" />
          Send
        </button>
      </form>
    </div>
  );
}
