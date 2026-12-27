import { useEffect, useRef, useState } from 'react';
import type { BallEvent, ChatMessage, ChatReaction, InningsSummary, OverRecap, PollItem } from '../types.ts';

interface UseMatchSocketOptions {
  matchId: string;
  initialSeq: number;
  onBall: (ball: BallEvent) => void;
  onCommentary: (seq: number, commentary: string) => void;
  onChat: (chat: ChatMessage) => void;
  onChatReaction: (messageId: string, reactions: ChatReaction[]) => void;
  onChatPin: (messageId: string, isPinned: boolean) => void;
  onChatDelete: (messageId: string) => void;
  onPollUpdate: (polls: PollItem[]) => void;
  onOverScored: () => void;
  onOverRecap: (recap: OverRecap) => void;
  onInningsSummary: (summary: InningsSummary) => void;
  onMatchReset: () => void;
}

export function useMatchSocket(opts: UseMatchSocketOptions) {
  const [wsStatus, setWsStatus] = useState<'connecting' | 'live' | 'reconnecting' | 'offline'>(
    navigator.onLine ? 'connecting' : 'offline'
  );
  const lastSeqRef = useRef<number>(opts.initialSeq);
  const optsRef = useRef(opts);
  optsRef.current = opts;

  useEffect(() => {
    const onOffline = () => setWsStatus('offline');
    const onOnline = () => setWsStatus('reconnecting');
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
    };
  }, []);

  useEffect(() => {
    let ws: WebSocket | null = null;
    let reconnectTimer: number | undefined;
    let closedByEffect = false;
    let attempt = 0;

    const connect = () => {
      if (closedByEffect) return;
      if (!navigator.onLine) {
        setWsStatus('offline');
        return;
      }

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const since = lastSeqRef.current;
      const wsUrl = `${proto}//${window.location.host}/ws?matchId=${encodeURIComponent(optsRef.current.matchId)}&since=${since}`;
      ws = new WebSocket(wsUrl);

      ws.onopen = () => {
        attempt = 0;
        setWsStatus('live');
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data as string);
          if (msg.type === 'ball') {
            const ball = msg as BallEvent;
            if (ball.seq > lastSeqRef.current) {
              lastSeqRef.current = ball.seq;
            }
            optsRef.current.onBall(ball);
          } else if (msg.type === 'commentary') {
            optsRef.current.onCommentary(msg.seq, msg.commentary);
          } else if (msg.type === 'chat') {
            optsRef.current.onChat(msg.data as ChatMessage);
          } else if (msg.type === 'chat_reaction') {
            optsRef.current.onChatReaction(msg.data.messageId, msg.data.reactions);
          } else if (msg.type === 'chat_pin') {
            optsRef.current.onChatPin(msg.data.messageId, msg.data.isPinned);
          } else if (msg.type === 'chat_delete') {
            optsRef.current.onChatDelete(msg.data.messageId);
          } else if (msg.type === 'poll_update') {
            optsRef.current.onPollUpdate(msg.data.polls);
          } else if (msg.type === 'over_scored') {
            optsRef.current.onOverScored();
          } else if (msg.type === 'over_recap') {
            optsRef.current.onOverRecap(msg.data as OverRecap);
          } else if (msg.type === 'innings_summary') {
            optsRef.current.onInningsSummary(msg.data as InningsSummary);
          } else if (msg.type === 'match_reset') {
            optsRef.current.onMatchReset();
          }
        } catch {
          // ignore malformed frame
        }
      };

      ws.onclose = () => {
        if (closedByEffect) return;
        setWsStatus(navigator.onLine ? 'reconnecting' : 'offline');
        const delay = Math.min(1000 * 2 ** attempt, 8000);
        attempt += 1;
        reconnectTimer = window.setTimeout(connect, delay);
      };
    };

    reconnectTimer = window.setTimeout(connect, 50);

    return () => {
      closedByEffect = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [opts.matchId]);

  return { wsStatus, setWsStatus };
}
