import type { FormEvent } from 'react';
import { Flag, MessageSquare, Pin, Send, Trash2, VolumeX } from 'lucide-react';
import type { ChatMessage, PollItem, User } from '../types.ts';

const EMOJIS = ['🔥', '👏', '🏏', '😮'];

interface ChatPanelProps {
  messages: ChatMessage[];
  polls: PollItem[];
  chatText: string;
  chatError: string | null;
  sending: boolean;
  user: User | null;
  onTextChange: (text: string) => void;
  onSubmit: (e: FormEvent) => void;
  onReact: (msgId: string, emoji: string) => void;
  onReport: (msgId: string) => void;
  onPin: (msgId: string) => void;
  onDelete: (msgId: string) => void;
  onMuteUser: (userId: string) => void;
  onVotePoll: (pollId: string, optionIndex: number) => void;
}

export function ChatPanel({
  messages,
  polls,
  chatText,
  chatError,
  sending,
  user,
  onTextChange,
  onSubmit,
  onReact,
  onReport,
  onPin,
  onDelete,
  onMuteUser,
  onVotePoll,
}: ChatPanelProps) {
  const pinned = messages.filter((m) => m.isPinned);

  return (
    <div className="space-y-4">
      {polls.length > 0 && (
        <div className="space-y-2">
          {polls.slice(0, 2).map((poll) => {
            const total = poll.counts.reduce((a, b) => a + b, 0);
            return (
              <div key={poll.id} className="rounded-2xl border border-emerald-500/30 bg-slate-900/80 p-3.5">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-white">{poll.question}</span>
                  {poll.sponsorName && (
                    <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-bold uppercase text-amber-300">
                      Sponsored by {poll.sponsorName}
                    </span>
                  )}
                </div>
                <div className="space-y-1.5">
                  {poll.options.map((opt, idx) => {
                    const cnt = poll.counts[idx] || 0;
                    const pct = total > 0 ? Math.round((cnt / total) * 100) : 0;
                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => onVotePoll(poll.id, idx)}
                        className="relative flex w-full items-center justify-between overflow-hidden rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-200 hover:border-emerald-500"
                      >
                        <span
                          className="absolute inset-y-0 left-0 bg-emerald-500/20"
                          style={{ width: `${pct}%` }}
                        />
                        <span className="relative z-10 font-medium">{opt}</span>
                        <span className="relative z-10 text-[11px] text-emerald-300">
                          {pct}% ({cnt})
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="flex flex-col rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <MessageSquare className="h-4 w-4 text-emerald-400" />
            <h2 className="text-sm font-bold text-white">Live Fan Chat</h2>
          </div>
          <span className="text-[11px] text-slate-400">AI moderated · 5 msg / 10s</span>
        </div>

        {pinned.length > 0 && (
          <div className="mb-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
            <span className="font-bold">Pinned:</span> {pinned[pinned.length - 1].userName}:{' '}
            {pinned[pinned.length - 1].text}
          </div>
        )}

        <div className="mb-3 h-72 space-y-2.5 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950/70 p-3">
          {messages.length === 0 ? (
            <p className="text-center text-xs text-slate-500">No messages yet. Start cheering!</p>
          ) : (
            messages.map((m) => (
              <div key={m.id} className="rounded-lg border border-slate-800/60 bg-slate-900/40 p-2 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="font-semibold text-emerald-400">{m.userName}</span>
                    {m.userRole === 'admin' && (
                      <span className="ml-1 rounded bg-amber-500/20 px-1 text-[10px] text-amber-300">
                        ADMIN
                      </span>
                    )}
                    <span className="mx-1.5 text-slate-600">·</span>
                    <span className="text-slate-200">{m.text}</span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {user && (
                      <button
                        type="button"
                        onClick={() => onReport(m.id)}
                        title="Report message"
                        aria-label="Report message"
                        className="rounded p-0.5 text-slate-500 hover:text-rose-400"
                      >
                        <Flag className="h-3 w-3" />
                      </button>
                    )}
                    {user?.role === 'admin' && (
                      <>
                        <button
                          type="button"
                          onClick={() => onPin(m.id)}
                          title="Pin message"
                          className="rounded p-0.5 text-slate-500 hover:text-amber-300"
                        >
                          <Pin className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onMuteUser(m.userId)}
                          title="Mute user 10m"
                          className="rounded p-0.5 text-slate-500 hover:text-amber-400"
                        >
                          <VolumeX className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDelete(m.id)}
                          title="Delete message"
                          className="rounded p-0.5 text-slate-500 hover:text-rose-400"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <div className="mt-1.5 flex flex-wrap items-center gap-1">
                  {EMOJIS.map((em) => {
                    const existing = m.reactions?.find((r) => r.emoji === em);
                    return (
                      <button
                        key={em}
                        type="button"
                        onClick={() => onReact(m.id, em)}
                        className={`rounded-full border px-1.5 py-0.5 text-[10px] transition ${
                          existing
                            ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                            : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:border-slate-600'
                        }`}
                      >
                        {em} {existing ? existing.count : ''}
                      </button>
                    );
                  })}
                </div>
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
    </div>
  );
}
