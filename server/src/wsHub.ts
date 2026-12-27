import { WebSocketServer, WebSocket } from 'ws';
import type { Server as HttpServer } from 'node:http';
import { URL } from 'node:url';
import type { DatabaseSync } from 'node:sqlite';
import { Redis } from 'ioredis';
import { config } from './config.js';
import { getBallsSince, getLastResetSeq, getMatchInfo } from './matchEngine.js';
import type { BallRecord } from './types.js';

interface ClientState {
  ws: WebSocket;
  matchId: string;
  replaying: boolean;
  lastSentSeq: number;
  liveBuffer: BallRecord[];
}

export type HubEvent =
  | { type: 'ball'; matchId: string; data: BallRecord }
  | { type: 'commentary'; matchId: string; seq: number; commentary: string }
  | { type: 'chat'; matchId: string; data: Record<string, unknown> }
  | { type: 'chat_reaction'; matchId: string; data: Record<string, unknown> }
  | { type: 'chat_pin'; matchId: string; data: Record<string, unknown> }
  | { type: 'chat_delete'; matchId: string; data: { messageId: string } }
  | { type: 'poll_update'; matchId: string; data: Record<string, unknown> }
  | { type: 'over_scored'; matchId: string; data: Record<string, unknown> }
  | { type: 'over_recap'; matchId: string; data: Record<string, unknown> }
  | { type: 'innings_summary'; matchId: string; data: Record<string, unknown> }
  | { type: 'match_reset'; matchId: string; data: Record<string, unknown> };

export class WsHub {
  private wss: WebSocketServer;
  private clients = new Set<ClientState>();
  private pub: Redis | null = null;
  private sub: Redis | null = null;
  private redisReady = false;
  private db: DatabaseSync;

  constructor(server: HttpServer, db: DatabaseSync) {
    this.db = db;
    this.wss = new WebSocketServer({ noServer: true });

    server.on('upgrade', (req, socket, head) => {
      socket.on('error', () => {});
      try {
        if (config.corsOrigins.length > 0) {
          const origin = req.headers.origin;
          if (origin && !config.corsOrigins.includes(origin)) {
            socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
            socket.destroy();
            return;
          }
        }
        const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
        if (url.pathname !== '/ws') {
          socket.destroy();
          return;
        }
        this.wss.handleUpgrade(req, socket, head, (ws) => {
          this.handleConnection(ws, url);
        });
      } catch {
        socket.destroy();
      }
    });

    if (config.redisUrl) {
      this.initRedis(config.redisUrl);
    }
  }

  private initRedis(redisUrl: string): void {
    try {
      const opts = {
        maxRetriesPerRequest: 3,
        retryStrategy: (times: number) => Math.min(times * 500, 5000),
      };
      this.pub = new Redis(redisUrl, opts);
      this.sub = new Redis(redisUrl, opts);

      this.pub.on('error', (err) => {
        this.redisReady = false;
        console.error('[Redis pub] error:', err.message);
      });
      this.pub.on('ready', () => {
        this.redisReady = true;
      });
      this.sub.on('error', (err) => {
        console.error('[Redis sub] error:', err.message);
      });
      this.sub.on('ready', () => {
        this.sub?.psubscribe('krikbuzz:match:*', (err) => {
          if (err) console.error('[Redis] psubscribe error:', err.message);
        });
      });

      this.sub.on('pmessage', (_pattern, _channel, message) => {
        try {
          const event = JSON.parse(message) as HubEvent;
          this.deliverLocally(event);
        } catch (err) {
          console.error('[Redis] message parse error:', err);
        }
      });
      console.log('WsHub initialized Redis pub/sub');
    } catch (err) {
      console.error('Redis init failed, falling back to in-memory hub:', err);
      this.pub = null;
      this.sub = null;
      this.redisReady = false;
    }
  }

  public getRedisClient(): Redis | null {
    return this.redisReady ? this.pub : null;
  }

  public isRedisConnected(): boolean {
    return Boolean(this.pub && this.redisReady);
  }

  private handleConnection(ws: WebSocket, url: URL): void {
    const matchId = url.searchParams.get('matchId') || 'demo';
    const sinceParam = url.searchParams.get('since');
    const sinceSeq = sinceParam !== null && !Number.isNaN(Number(sinceParam)) ? Number(sinceParam) : 0;

    const state: ClientState = {
      ws,
      matchId,
      replaying: true,
      lastSentSeq: sinceSeq,
      liveBuffer: [],
    };
    this.clients.add(state);

    ws.on('close', () => {
      this.clients.delete(state);
    });
    ws.on('error', () => {
      this.clients.delete(state);
    });

    try {
      // If a match cycle reset happened after the client's last seq, notify client first so it clears stale balls
      const lastResetSeq = getLastResetSeq(this.db, matchId);
      if (sinceSeq > 0 && lastResetSeq > sinceSeq && ws.readyState === WebSocket.OPEN) {
        const info = getMatchInfo(this.db, matchId);
        ws.send(
          JSON.stringify({
            type: 'match_reset',
            matchId,
            data: { cycle: info?.cycle || 1 },
          })
        );
      }

      const missed = getBallsSince(this.db, matchId, sinceSeq);
      for (const ball of missed) {
        if (ws.readyState === WebSocket.OPEN && ball.seq > state.lastSentSeq) {
          ws.send(JSON.stringify({ type: 'ball', ...ball }));
          state.lastSentSeq = ball.seq;
        }
      }
      state.liveBuffer.sort((a, b) => a.seq - b.seq);
      for (const ball of state.liveBuffer) {
        if (ws.readyState === WebSocket.OPEN && ball.seq > state.lastSentSeq) {
          ws.send(JSON.stringify({ type: 'ball', ...ball }));
          state.lastSentSeq = ball.seq;
        }
      }
      state.liveBuffer = [];
      state.replaying = false;
    } catch (err) {
      console.error('Replay error:', err);
      state.replaying = false;
    }
  }

  public publish(event: HubEvent): void {
    if (this.pub && this.redisReady) {
      this.pub.publish(`krikbuzz:match:${event.matchId}`, JSON.stringify(event)).catch((err) => {
        console.error('Redis publish error, delivering locally:', err);
        this.deliverLocally(event);
      });
    } else {
      this.deliverLocally(event);
    }
  }

  private deliverLocally(event: HubEvent): void {
    for (const client of this.clients) {
      if (client.matchId !== event.matchId || client.ws.readyState !== WebSocket.OPEN) {
        continue;
      }
      if (event.type === 'ball') {
        const ball = event.data;
        if (client.replaying) {
          client.liveBuffer.push(ball);
          continue;
        }
        if (ball.seq <= client.lastSentSeq) {
          continue;
        }
        client.ws.send(JSON.stringify({ type: 'ball', ...ball }));
        client.lastSentSeq = ball.seq;
      } else {
        client.ws.send(JSON.stringify(event));
      }
    }
  }

  public getClientCount(matchId?: string): number {
    if (!matchId) return this.clients.size;
    let count = 0;
    for (const c of this.clients) {
      if (c.matchId === matchId) count++;
    }
    return count;
  }

  public close(): void {
    for (const c of this.clients) {
      c.ws.close();
    }
    this.clients.clear();
    this.wss.close();
    this.pub?.disconnect();
    this.sub?.disconnect();
  }
}
