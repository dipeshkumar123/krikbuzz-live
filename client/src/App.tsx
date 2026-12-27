import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import {
  Bell,
  BellOff,
  LogIn,
  LogOut,
  Play,
  Sparkles,
  Trophy,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { apiFetch } from './api.ts';
import { AskAiPanel } from './components/AskAiPanel.tsx';
import { AuthModal } from './components/AuthModal.tsx';
import { ChatPanel } from './components/ChatPanel.tsx';
import { PredictionsPanel } from './components/PredictionsPanel.tsx';
import { RealLivePanel, type CategoryFilter } from './components/RealLivePanel.tsx';
import { ScorecardPanel } from './components/ScorecardPanel.tsx';
import { useMatchSocket } from './hooks/useMatchSocket.ts';
import type {
  BallEvent,
  ChatMessage,
  InningsSummary,
  LeaderboardEntry,
  MatchInfo,
  PredictionBucket,
  PredictionItem,
  RealLiveMatch,
  RealMatchDetail,
  User,
} from './types.ts';

type TabId = 'feed' | 'scorecard' | 'predict' | 'ranks' | 'chat' | 'ask';

const TABS: { id: TabId; label: string }[] = [
  { id: 'feed', label: 'Live' },
  { id: 'scorecard', label: 'Scorecard' },
  { id: 'predict', label: 'Predict' },
  { id: 'ranks', label: 'Ranks' },
  { id: 'chat', label: 'Chat' },
  { id: 'ask', label: 'Ask AI' },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>('feed');
  const [match, setMatch] = useState<MatchInfo | null>(() => {
    try {
      const cached = localStorage.getItem('krikbuzz_cached_match');
      return cached ? (JSON.parse(cached) as MatchInfo) : null;
    } catch {
      return null;
    }
  });
  const [balls, setBalls] = useState<BallEvent[]>(() => {
    try {
      const cached = localStorage.getItem('krikbuzz_cached_balls');
      return cached ? (JSON.parse(cached) as BallEvent[]) : [];
    } catch {
      return [];
    }
  });
  const [summaries, setSummaries] = useState<InningsSummary[]>([]);
  const [loadingMatch, setLoadingMatch] = useState(true);
  const [matchError, setMatchError] = useState<string | null>(null);

  // Auth
  const [token, setToken] = useState<string | null>(() => localStorage.getItem('krikbuzz_token'));
  const [user, setUser] = useState<User | null>(() => {
    try {
      const raw = localStorage.getItem('krikbuzz_user');
      return raw ? (JSON.parse(raw) as User) : null;
    } catch {
      return null;
    }
  });
  const [showAuth, setShowAuth] = useState(false);

  // Predictions & Leaderboard
  const [predictions, setPredictions] = useState<PredictionItem[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [predStatus, setPredStatus] = useState<string | null>(null);
  const [predError, setPredError] = useState<string | null>(null);

  // Chat
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatText, setChatText] = useState('');
  const [chatError, setChatError] = useState<string | null>(null);
  const [sendingChat, setSendingChat] = useState(false);

  // Ask AI
  const [askInput, setAskInput] = useState('');
  const [askHistory, setAskHistory] = useState<{ q: string; a: string }[]>([]);
  const [asking, setAsking] = useState(false);
  const [listening, setListening] = useState(false);

  // Notifications & Real-time external matches
  const [wicketAlerts, setWicketAlerts] = useState(false);
  const [realLiveMatches, setRealLiveMatches] = useState<RealLiveMatch[]>([]);
  const [realLiveSource, setRealLiveSource] = useState<string>('');
  const [realLiveUpdatedAt, setRealLiveUpdatedAt] = useState<string>('');
  const [loadingRealLive, setLoadingRealLive] = useState<boolean>(true);
  const [selectedRealMatch, setSelectedRealMatch] = useState<RealLiveMatch | null>(null);
  const [selectedRealDetail, setSelectedRealDetail] = useState<RealMatchDetail | null>(null);
  const [loadingRealDetail, setLoadingRealDetail] = useState<boolean>(false);
  const [realCategory, setRealCategory] = useState<CategoryFilter>('all');

  const userPickedDemoRef = useRef(false);

  const refreshMatch = useCallback(async () => {
    try {
      const data = await apiFetch<{ match: MatchInfo; inningsSummaries: InningsSummary[] }>(
        '/api/matches/demo'
      );
      setMatch(data.match);
      setSummaries(data.inningsSummaries || []);
      localStorage.setItem('krikbuzz_cached_match', JSON.stringify(data.match));
      setMatchError(null);
    } catch (err) {
      if (navigator.onLine) {
        setMatchError(err instanceof Error ? err.message : 'Failed to load match');
      }
    } finally {
      setLoadingMatch(false);
    }
  }, []);

  const refreshLeaderboard = useCallback(async () => {
    try {
      const data = await apiFetch<{ leaderboard: LeaderboardEntry[] }>(
        '/api/matches/demo/leaderboard'
      );
      setLeaderboard(data.leaderboard);
    } catch {
      // ignore offline
    }
  }, []);

  const refreshPredictions = useCallback(async () => {
    if (!token) {
      setPredictions([]);
      return;
    }
    try {
      const data = await apiFetch<{ predictions: PredictionItem[] }>(
        '/api/matches/demo/predictions',
        {},
        token
      );
      setPredictions(data.predictions);
    } catch {
      // ignore
    }
  }, [token]);

  const refreshChat = useCallback(async () => {
    try {
      const data = await apiFetch<{ messages: ChatMessage[] }>('/api/matches/demo/chat');
      setChatMessages(data.messages);
    } catch {
      // ignore
    }
  }, []);

  const refreshRealLive = useCallback(async (force = false) => {
    try {
      const data = await apiFetch<{ matches: RealLiveMatch[]; source: string; fetchedAt?: string }>(
        `/api/live-scores${force ? '?refresh=1' : ''}`
      );
      const merged = data.matches || [];
      setRealLiveMatches(merged);
      setRealLiveSource(data.source || '');
      setRealLiveUpdatedAt(data.fetchedAt || new Date().toISOString());
      setSelectedRealMatch((prev) => {
        if (prev) {
          return merged.find((m) => m.id === prev.id) || prev;
        }
        if (!userPickedDemoRef.current && merged.length > 0) {
          return (
            merged.find((m) => m.isLiveNow && m.category === 'international') ||
            merged.find((m) => m.isLiveNow) ||
            merged.find((m) => m.category === 'international') ||
            merged[0] ||
            null
          );
        }
        return null;
      });
    } catch {
      // ignore offline
    } finally {
      setLoadingRealLive(false);
    }
  }, []);

  useEffect(() => {
    void refreshMatch();
    void refreshLeaderboard();
    void refreshChat();
    void refreshRealLive();
    const liveTimer = window.setInterval(() => void refreshRealLive(), 15_000);
    return () => window.clearInterval(liveTimer);
  }, [refreshMatch, refreshLeaderboard, refreshChat, refreshRealLive]);

  useEffect(() => {
    void refreshPredictions();
  }, [refreshPredictions]);

  useEffect(() => {
    if (!predStatus) return;
    const t = window.setTimeout(() => setPredStatus(null), 4000);
    return () => window.clearTimeout(t);
  }, [predStatus]);

  useEffect(() => {
    if (!selectedRealMatch) {
      setSelectedRealDetail(null);
      return;
    }
    let cancelled = false;
    const fetchDetail = async () => {
      setLoadingRealDetail(true);
      try {
        const res = await apiFetch<{ detail: RealMatchDetail }>(
          `/api/live-scores/${selectedRealMatch.id}`
        );
        if (!cancelled) setSelectedRealDetail(res.detail);
      } catch {
        // ignore transient or non-cricket match without detail JSON
      } finally {
        if (!cancelled) setLoadingRealDetail(false);
      }
    };
    void fetchDetail();
    const timer = window.setInterval(() => void fetchDetail(), 15_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [selectedRealMatch]);

  const { wsStatus } = useMatchSocket({
    matchId: 'demo',
    initialSeq: balls.length > 0 ? balls[balls.length - 1].seq : 0,
    wicketAlerts,
    onBall: (ball) => {
      setBalls((prev) => {
        if (prev.some((b) => b.seq === ball.seq)) return prev;
        const next = [...prev, ball].slice(-80);
        try {
          localStorage.setItem('krikbuzz_cached_balls', JSON.stringify(next));
        } catch {
          // ignore quota
        }
        return next;
      });
      void refreshMatch();
    },
    onCommentary: (seq, commentary) => {
      setBalls((prev) => prev.map((b) => (b.seq === seq ? { ...b, commentary } : b)));
    },
    onChat: (chat) => {
      setChatMessages((prev) => (prev.some((m) => m.id === chat.id) ? prev : [...prev, chat].slice(-60)));
    },
    onOverScored: () => {
      void refreshLeaderboard();
      void refreshPredictions();
    },
    onInningsSummary: (summary) => {
      setSummaries((prev) => [summary, ...prev].slice(0, 4));
    },
    onMatchReset: () => {
      setBalls([]);
      try {
        localStorage.removeItem('krikbuzz_cached_balls');
      } catch {
        // ignore
      }
      void refreshMatch();
      void refreshPredictions();
      void refreshLeaderboard();
    },
  });

  function handleAuthSuccess(newToken: string, newUser: User) {
    setToken(newToken);
    setUser(newUser);
    localStorage.setItem('krikbuzz_token', newToken);
    localStorage.setItem('krikbuzz_user', JSON.stringify(newUser));
  }

  function handleLogout() {
    setToken(null);
    setUser(null);
    localStorage.removeItem('krikbuzz_token');
    localStorage.removeItem('krikbuzz_user');
  }

  async function toggleWicketAlerts() {
    if (!('Notification' in window)) return;
    if (wicketAlerts) {
      setWicketAlerts(false);
      return;
    }
    const perm = await Notification.requestPermission();
    if (perm === 'granted') {
      setWicketAlerts(true);
    }
  }

  async function handlePredict(overNum: number, bucket: PredictionBucket) {
    if (!token) {
      setShowAuth(true);
      return;
    }
    if (!match) return;
    setPredError(null);
    setPredStatus(null);
    try {
      await apiFetch(
        '/api/matches/demo/predictions',
        {
          method: 'POST',
          body: JSON.stringify({ innings: match.currentInnings, over: overNum, bucket }),
        },
        token
      );
      setPredStatus(`Locked in "${bucket}" for Over ${overNum}!`);
      void refreshPredictions();
    } catch (err) {
      setPredError(err instanceof Error ? err.message : 'Could not submit prediction');
    }
  }

  async function handleSendChat(e: FormEvent) {
    e.preventDefault();
    if (!token) {
      setShowAuth(true);
      return;
    }
    const trimmed = chatText.trim();
    if (!trimmed) return;
    setSendingChat(true);
    setChatError(null);
    try {
      await apiFetch(
        '/api/matches/demo/chat',
        { method: 'POST', body: JSON.stringify({ text: trimmed }) },
        token
      );
      setChatText('');
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Failed to send message');
    } finally {
      setSendingChat(false);
    }
  }

  async function handleAskSubmit(questionText: string) {
    const q = questionText.trim();
    if (!q) return;
    setAsking(true);
    try {
      const res = await apiFetch<{ answer: string }>('/api/matches/demo/ask', {
        method: 'POST',
        body: JSON.stringify({
          question: q,
          selectedMatchTitle: selectedRealMatch?.title,
          selectedMatchId: selectedRealMatch?.id,
        }),
      });
      setAskHistory((prev) => [{ q, a: res.answer }, ...prev]);
      setAskInput('');
    } catch (err) {
      setAskHistory((prev) => [
        { q, a: err instanceof Error ? err.message : 'Error asking match AI' },
        ...prev,
      ]);
    } finally {
      setAsking(false);
    }
  }

  function handleVoiceAsk() {
    const SpeechRec =
      (
        window as unknown as {
          SpeechRecognition?: new () => unknown;
          webkitSpeechRecognition?: new () => unknown;
        }
      ).SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition;

    if (!SpeechRec) {
      setAskHistory((prev) => [
        { q: 'Voice input', a: 'Voice recognition is not supported in this browser.' },
        ...prev,
      ]);
      return;
    }

    const recognition = new SpeechRec() as {
      lang: string;
      interimResults: boolean;
      onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
      onerror: () => void;
      onend: () => void;
      start: () => void;
    };
    recognition.lang = 'en-IN';
    recognition.interimResults = false;
    setListening(true);
    recognition.onresult = (event) => {
      const transcript = event.results[0]?.[0]?.transcript || '';
      if (transcript) {
        setAskInput(transcript);
        void handleAskSubmit(transcript);
      }
    };
    recognition.onerror = () => setListening(false);
    recognition.onend = () => setListening(false);
    recognition.start();
  }

  async function handleAdminSimulate() {
    if (!token) return;
    try {
      await apiFetch('/api/matches/demo/simulate', { method: 'POST' }, token);
    } catch {
      // ignore
    }
  }

  function handleTabKeyDown(e: KeyboardEvent<HTMLButtonElement>, idx: number) {
    if (e.key === 'ArrowRight') {
      setActiveTab(TABS[(idx + 1) % TABS.length].id);
    } else if (e.key === 'ArrowLeft') {
      setActiveTab(TABS[(idx - 1 + TABS.length) % TABS.length].id);
    }
  }

  const sc = match?.scorecard;

  return (
    <div className="min-h-screen bg-[#090d16] text-slate-100">
      {/* Sticky Live Scoreboard Header */}
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#0d1322]/95 backdrop-blur-md">
        <div className="mx-auto max-w-3xl px-4 py-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-500 font-black text-slate-950">
                K
              </span>
              <div>
                <h1 className="text-sm font-bold tracking-tight text-white sm:text-base">
                  Krikbuzz Live
                </h1>
                <p className="flex items-center gap-1.5 text-[11px] text-slate-400">
                  <span className="max-w-[180px] truncate sm:max-w-xs">
                    {selectedRealMatch
                      ? selectedRealMatch.title
                      : match
                      ? match.title
                      : 'Loading match...'}
                  </span>
                  {selectedRealMatch ? (
                    <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-emerald-300">
                      Real Live
                    </span>
                  ) : (
                    <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-amber-300">
                      Demo Sim
                    </span>
                  )}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                  wsStatus === 'live'
                    ? 'bg-emerald-500/15 text-emerald-400'
                    : wsStatus === 'offline'
                    ? 'bg-slate-700/60 text-slate-300'
                    : 'bg-amber-500/15 text-amber-300'
                }`}
              >
                {wsStatus === 'offline' ? (
                  <WifiOff className="h-3 w-3" />
                ) : (
                  <Wifi className="h-3 w-3" />
                )}
                {wsStatus === 'live'
                  ? 'LIVE'
                  : wsStatus === 'offline'
                  ? 'OFFLINE'
                  : 'SYNCING'}
              </span>

              <button
                type="button"
                onClick={toggleWicketAlerts}
                aria-label={
                  wicketAlerts ? 'Disable wicket notifications' : 'Enable wicket notifications'
                }
                title="Wicket Push Alerts"
                className={`rounded-lg border p-1.5 transition ${
                  wicketAlerts
                    ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-400'
                    : 'border-slate-700 text-slate-400 hover:text-white'
                }`}
              >
                {wicketAlerts ? <Bell className="h-4 w-4" /> : <BellOff className="h-4 w-4" />}
              </button>

              {user?.role === 'admin' && (
                <button
                  type="button"
                  onClick={handleAdminSimulate}
                  title="Admin: Simulate next ball"
                  className="inline-flex items-center gap-1 rounded-lg bg-amber-500/20 px-2.5 py-1.5 text-xs font-semibold text-amber-300 hover:bg-amber-500/30"
                >
                  <Play className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Ball</span>
                </button>
              )}

              {user ? (
                <button
                  type="button"
                  onClick={handleLogout}
                  aria-label="Log out"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-500"
                >
                  <span className="max-w-[80px] truncate">{user.name}</span>
                  <LogOut className="h-3.5 w-3.5 text-slate-400" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowAuth(true)}
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
                >
                  <LogIn className="h-3.5 w-3.5" />
                  Sign In
                </button>
              )}
            </div>
          </div>

          {/* Score Strip */}
          {selectedRealMatch ? (
            <div className="mt-3 rounded-2xl border border-emerald-500/40 bg-slate-900/90 p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-1">
                  {selectedRealMatch.title.split(/\s+v\s+/i).map((side, i) => (
                    <div
                      key={i}
                      className={
                        i === 0
                          ? 'text-base font-extrabold tracking-tight text-white sm:text-lg'
                          : 'text-sm font-semibold text-emerald-300'
                      }
                    >
                      {side.trim()}
                    </div>
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  <a
                    href={selectedRealMatch.link}
                    target="_blank"
                    rel="noreferrer"
                    className="rounded-lg bg-emerald-500 px-2.5 py-1 text-[11px] font-bold text-slate-950 transition hover:bg-emerald-400"
                  >
                    Full Scorecard ↗
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      userPickedDemoRef.current = true;
                      setSelectedRealMatch(null);
                    }}
                    className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-[11px] font-semibold text-slate-300 transition hover:border-amber-400 hover:text-amber-300"
                  >
                    Demo Sim
                  </button>
                </div>
              </div>
              <div className="mt-2 flex items-center justify-between text-[11px] text-slate-400">
                <span>
                  {selectedRealMatch.statusText || 'Live from external feed'} · Auto-updates every 15s
                </span>
                {realLiveUpdatedAt && (
                  <span>
                    {new Date(realLiveUpdatedAt).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    })}
                  </span>
                )}
              </div>
            </div>
          ) : (
            sc && (
              <div className="mt-3 rounded-2xl border border-slate-800 bg-slate-900/90 p-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div className="flex items-baseline gap-2.5">
                    <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 text-xs font-bold text-emerald-400">
                      {sc.battingTeam}
                    </span>
                    <span className="text-2xl font-extrabold tracking-tight text-white">
                      {sc.runs}/{sc.wickets}
                    </span>
                    <span className="text-sm font-medium text-slate-400">({sc.overs} ov)</span>
                  </div>

                  <div className="flex items-center gap-3 text-xs text-slate-300">
                    <span>
                      RR <strong className="text-white">{sc.runRate}</strong>
                    </span>
                    {match?.targetRuns && (
                      <span className="rounded-md bg-amber-500/15 px-2 py-0.5 font-semibold text-amber-300">
                        Target {match.targetRuns}
                      </span>
                    )}
                  </div>
                </div>

                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                  <div className="truncate">
                    {sc.striker && (
                      <span>
                        <strong className="text-slate-200">{sc.striker}*</strong> &amp;{' '}
                        {sc.nonStriker}
                      </span>
                    )}
                    {sc.currentBowler && (
                      <span className="ml-2 text-slate-500">· Bowler: {sc.currentBowler}</span>
                    )}
                  </div>
                  <div className="flex items-center gap-1">
                    {sc.currentOverBalls.map((b, i) => (
                      <span
                        key={i}
                        className={`inline-flex h-5 min-w-[20px] items-center justify-center rounded-full px-1 text-[10px] font-bold ${
                          b === 'W'
                            ? 'bg-rose-500 text-white'
                            : b === '6'
                            ? 'bg-emerald-500 text-slate-950'
                            : b === '4'
                            ? 'bg-sky-500 text-slate-950'
                            : 'bg-slate-800 text-slate-300'
                        }`}
                      >
                        {b === '0' ? '•' : b}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            )
          )}

          {/* Navigation Tabs */}
          <nav
            role="tablist"
            aria-label="Match centre sections"
            className="mt-3 flex gap-1 overflow-x-auto pb-0.5"
          >
            {TABS.map((t, idx) => (
              <button
                key={t.id}
                id={`tab-${t.id}`}
                role="tab"
                aria-selected={activeTab === t.id}
                aria-controls={`panel-${t.id}`}
                onClick={() => setActiveTab(t.id)}
                onKeyDown={(e) => handleTabKeyDown(e, idx)}
                className={`flex-1 whitespace-nowrap rounded-xl px-3 py-2 text-xs font-semibold transition ${
                  activeTab === t.id
                    ? 'bg-emerald-500 text-slate-950'
                    : 'bg-slate-900/70 text-slate-400 hover:bg-slate-800 hover:text-white'
                }`}
              >
                {t.label}
              </button>
            ))}
          </nav>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-3xl px-4 py-4 pb-12">
        <RealLivePanel
          matches={realLiveMatches}
          source={realLiveSource}
          updatedAt={realLiveUpdatedAt}
          loading={loadingRealLive}
          category={realCategory}
          selectedMatch={selectedRealMatch}
          onCategoryChange={setRealCategory}
          onSelectMatch={(rm) => {
            if (!rm) {
              userPickedDemoRef.current = true;
              setSelectedRealMatch(null);
            } else {
              userPickedDemoRef.current = false;
              setSelectedRealMatch(rm);
            }
          }}
          onRefresh={() => void refreshRealLive(true)}
        />

        {wsStatus === 'offline' && (
          <div className="mb-4 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
            You are offline. Showing cached scorecard &amp; commentary. Missed balls will sync
            automatically when reconnected.
          </div>
        )}

        {matchError && (
          <div
            role="alert"
            className="mb-4 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-300"
          >
            {matchError}
          </div>
        )}

        {loadingMatch && !match ? (
          <div className="space-y-3">
            <div className="h-24 animate-pulse rounded-2xl bg-slate-900" />
            <div className="h-20 animate-pulse rounded-2xl bg-slate-900" />
          </div>
        ) : (
          <>
            {activeTab === 'feed' && (
              <section
                id="panel-feed"
                role="tabpanel"
                aria-labelledby="tab-feed"
                className="space-y-3"
              >
                {selectedRealMatch ? (
                  <>
                    <div className="rounded-2xl border border-emerald-500/30 bg-slate-900/70 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="text-xs font-bold uppercase tracking-wider text-emerald-400">
                            Real-Time Match Feed
                          </div>
                          <div className="mt-0.5 text-sm font-semibold text-white">
                            {selectedRealDetail?.description || selectedRealMatch.title}
                          </div>
                        </div>
                        <a
                          href={selectedRealMatch.link}
                          target="_blank"
                          rel="noreferrer"
                          className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-emerald-400"
                        >
                          Full Details ↗
                        </a>
                      </div>
                      {selectedRealDetail?.status && (
                        <p className="mt-2 text-xs text-emerald-300">{selectedRealDetail.status}</p>
                      )}
                    </div>

                    {loadingRealDetail && !selectedRealDetail ? (
                      <div className="h-24 animate-pulse rounded-2xl bg-slate-900" />
                    ) : selectedRealDetail && selectedRealDetail.recentBalls.length > 0 ? (
                      <div className="space-y-2.5">
                        {selectedRealDetail.recentBalls.map((rb, idx) => (
                          <article
                            key={idx}
                            className="flex items-start gap-3 rounded-2xl border border-slate-800/80 bg-slate-900/60 p-3.5"
                          >
                            <div className="flex flex-col items-center gap-1">
                              <span className="text-[11px] font-semibold text-slate-400">
                                {rb.over}
                              </span>
                              <span className="inline-flex min-w-[34px] items-center justify-center rounded-lg bg-slate-800 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300">
                                {rb.event || '•'}
                              </span>
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-semibold text-white">{rb.players}</p>
                              {rb.text && (
                                <p className="mt-1 text-xs leading-relaxed text-slate-300">
                                  {rb.text}
                                </p>
                              )}
                            </div>
                          </article>
                        ))}
                      </div>
                    ) : (
                      <div className="rounded-2xl border border-slate-800 bg-slate-900/50 p-6 text-center text-xs text-slate-400">
                        Live score updates every 15s. Ball-by-ball text is not available for this
                        match — open Full Details or switch to Demo Sim.
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    {summaries.length > 0 && (
                      <div className="rounded-2xl border border-emerald-500/30 bg-emerald-950/20 p-4">
                        <div className="mb-2 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-emerald-400">
                          <Sparkles className="h-4 w-4" />
                          AI Innings Highlights · {summaries[0].battingTeam} (
                          {summaries[0].totalRuns}/{summaries[0].totalWickets})
                        </div>
                        <ul className="space-y-1 text-xs text-slate-200">
                          {summaries[0].highlights.map((h, i) => (
                            <li key={i}>• {h}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    <div aria-live="polite" className="space-y-2.5">
                      {balls.length === 0 ? (
                        <div className="rounded-2xl border border-slate-800 bg-slate-900/50 p-6 text-center text-sm text-slate-400">
                          Waiting for the next delivery...
                        </div>
                      ) : (
                        [...balls].reverse().map((b) => (
                          <article
                            key={b.seq}
                            className="flex items-start gap-3 rounded-2xl border border-slate-800/80 bg-slate-900/60 p-3.5"
                          >
                            <div className="flex flex-col items-center gap-1">
                              <span className="text-[11px] font-semibold text-slate-400">
                                {b.over - 1}.{b.ballInOver}
                              </span>
                              <span
                                className={`inline-flex h-7 min-w-[28px] items-center justify-center rounded-lg px-1.5 text-xs font-bold ${
                                  b.isWicket
                                    ? 'bg-rose-500 text-white'
                                    : b.runsOffBat === 6
                                    ? 'bg-emerald-500 text-slate-950'
                                    : b.runsOffBat === 4
                                    ? 'bg-sky-500 text-slate-950'
                                    : 'bg-slate-800 text-slate-200'
                                }`}
                              >
                                {b.isWicket
                                  ? 'W'
                                  : b.extraType === 'wide'
                                  ? 'wd'
                                  : b.extraType === 'noball'
                                  ? 'nb'
                                  : b.runsOffBat + b.extras}
                              </span>
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="text-sm leading-relaxed text-slate-100">
                                {b.commentary}
                              </p>
                              <p className="mt-1 text-[11px] text-slate-500">
                                Seq #{b.seq} · {b.totalRuns}/{b.totalWickets} ({b.oversDisplay} ov)
                              </p>
                            </div>
                          </article>
                        ))
                      )}
                    </div>
                  </>
                )}
              </section>
            )}

            {activeTab === 'scorecard' && (
              <section id="panel-scorecard" role="tabpanel" aria-labelledby="tab-scorecard">
                {selectedRealMatch ? (
                  <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-bold text-white">
                          {selectedRealDetail?.description || selectedRealMatch.title}
                        </h3>
                        {selectedRealDetail?.status && (
                          <p className="mt-0.5 text-xs text-emerald-300">
                            {selectedRealDetail.status}
                          </p>
                        )}
                      </div>
                      <a
                        href={selectedRealMatch.link}
                        target="_blank"
                        rel="noreferrer"
                        className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-emerald-400"
                      >
                        Full Scorecard ↗
                      </a>
                    </div>

                    {loadingRealDetail && !selectedRealDetail ? (
                      <div className="h-24 animate-pulse rounded-xl bg-slate-800/60" />
                    ) : selectedRealDetail ? (
                      <div className="space-y-4">
                        {selectedRealDetail.innings.length > 0 && (
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            {selectedRealDetail.innings.map((inn) => (
                              <div
                                key={inn.inningsNumber}
                                className="rounded-xl border border-slate-800 bg-slate-950/70 p-3"
                              >
                                <div className="text-xs font-semibold text-slate-400">
                                  Innings {inn.inningsNumber} · {inn.teamName}
                                </div>
                                <div className="mt-1 text-lg font-extrabold text-white">
                                  {inn.runs}/{inn.wickets}{' '}
                                  <span className="text-xs font-normal text-slate-400">
                                    ({inn.overs} ov · RR {inn.runRate})
                                  </span>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}

                        {selectedRealDetail.currentBatters.length > 0 && (
                          <div className="overflow-x-auto">
                            <table className="w-full text-left text-xs">
                              <thead>
                                <tr className="border-b border-slate-800 text-slate-400">
                                  <th className="py-1.5 pr-2 font-medium">Current Batter</th>
                                  <th className="py-1.5 px-2 text-right font-medium">R</th>
                                  <th className="py-1.5 px-2 text-right font-medium">B</th>
                                  <th className="py-1.5 px-2 text-right font-medium">4s</th>
                                  <th className="py-1.5 px-2 text-right font-medium">6s</th>
                                  <th className="py-1.5 pl-2 text-right font-medium">SR</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-800/60">
                                {selectedRealDetail.currentBatters.map((b) => (
                                  <tr key={b.name} className="text-slate-200">
                                    <td className="py-1.5 pr-2 font-medium">{b.name}</td>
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

                        {selectedRealDetail.currentBowlers.length > 0 && (
                          <div className="overflow-x-auto border-t border-slate-800 pt-3">
                            <table className="w-full text-left text-xs">
                              <thead>
                                <tr className="border-b border-slate-800 text-slate-400">
                                  <th className="py-1.5 pr-2 font-medium">Current Bowler</th>
                                  <th className="py-1.5 px-2 text-right font-medium">O</th>
                                  <th className="py-1.5 px-2 text-right font-medium">R</th>
                                  <th className="py-1.5 px-2 text-right font-medium">W</th>
                                  <th className="py-1.5 pl-2 text-right font-medium">Econ</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-800/60">
                                {selectedRealDetail.currentBowlers.map((bw) => (
                                  <tr key={bw.name} className="text-slate-200">
                                    <td className="py-1.5 pr-2 font-medium">{bw.name}</td>
                                    <td className="py-1.5 px-2 text-right text-slate-400">{bw.overs}</td>
                                    <td className="py-1.5 px-2 text-right text-slate-400">
                                      {bw.runsConceded}
                                    </td>
                                    <td className="py-1.5 px-2 text-right font-semibold text-emerald-400">
                                      {bw.wickets}
                                    </td>
                                    <td className="py-1.5 pl-2 text-right text-slate-400">
                                      {bw.economy}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    ) : (
                      <p className="text-xs text-slate-400">
                        Detailed scorecard not available for this match yet.
                      </p>
                    )}
                  </div>
                ) : (
                  sc && <ScorecardPanel scorecard={sc} firstInnings={match?.firstInnings} />
                )}
              </section>
            )}

            {activeTab === 'predict' && (
              <section id="panel-predict" role="tabpanel" aria-labelledby="tab-predict">
                <PredictionsPanel
                  match={match}
                  user={user}
                  predictions={predictions}
                  predStatus={predStatus}
                  predError={predError}
                  hasSelectedRealMatch={Boolean(selectedRealMatch)}
                  onSwitchToDemo={() => {
                    userPickedDemoRef.current = true;
                    setSelectedRealMatch(null);
                  }}
                  onPredict={(over, bucket) => void handlePredict(over, bucket)}
                />
              </section>
            )}

            {activeTab === 'ranks' && (
              <section
                id="panel-ranks"
                role="tabpanel"
                aria-labelledby="tab-ranks"
                className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4"
              >
                <div className="mb-3 flex items-center gap-2">
                  <Trophy className="h-4 w-4 text-amber-400" />
                  <h2 className="text-sm font-bold text-white">Live Fan Leaderboard</h2>
                </div>
                {leaderboard.length === 0 ? (
                  <p className="text-xs text-slate-400">
                    No predictions scored yet. Be the first to predict an over!
                  </p>
                ) : (
                  <div className="space-y-2">
                    {leaderboard.map((entry) => (
                      <div
                        key={entry.userId}
                        className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2.5 text-xs"
                      >
                        <div className="flex items-center gap-3">
                          <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-slate-800 font-bold text-slate-200">
                            {entry.rank}
                          </span>
                          <div>
                            <div className="font-semibold text-white">{entry.name}</div>
                            <div className="text-[11px] text-slate-400">
                              {entry.predictionsCount} predictions · {entry.exactHits} exact
                            </div>
                          </div>
                        </div>
                        <span className="text-sm font-bold text-emerald-400">
                          {entry.points} pts
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            {activeTab === 'chat' && (
              <section id="panel-chat" role="tabpanel" aria-labelledby="tab-chat">
                <ChatPanel
                  messages={chatMessages}
                  chatText={chatText}
                  chatError={chatError}
                  sending={sendingChat}
                  user={user}
                  onTextChange={setChatText}
                  onSubmit={(e) => void handleSendChat(e)}
                />
              </section>
            )}

            {activeTab === 'ask' && (
              <section id="panel-ask" role="tabpanel" aria-labelledby="tab-ask">
                <AskAiPanel
                  askInput={askInput}
                  askHistory={askHistory}
                  asking={asking}
                  listening={listening}
                  onInputChange={setAskInput}
                  onAsk={(q) => void handleAskSubmit(q)}
                  onVoiceAsk={handleVoiceAsk}
                />
              </section>
            )}
          </>
        )}
      </main>

      {showAuth && (
        <AuthModal onClose={() => setShowAuth(false)} onSuccess={handleAuthSuccess} />
      )}
    </div>
  );
}
