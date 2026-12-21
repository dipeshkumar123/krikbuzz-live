import { WebSocketServer, WebSocket } from 'ws';
import type { Server as HttpServer } from 'node:http';
import { URL } from 'node:url';
import type { DatabaseSync } from 'node:sqlite';
import { Redis } from 'ioredis';
import { config } from './config.js';
import { getBallsSince } from './matchEngine.js';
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
  | { type: 'over_scored'; matchId: string; data: Record<string, unknown> }
  | { type: 'innings_summary'; matchId: string; data: Record<string, unknown> }
  | { type: 'match_reset'; matchId: string; data: Record<string, unknown> };

export class WsHub {
  private wss: WebSocketServer;
  private clients = new Set<ClientState>();
  private pub: Redis | null = null;
  private sub: Redis | null = null;
  private db: DatabaseSync;

  constructor(server: HttpServer, db: DatabaseSync) {
    this.db = db;
    this.wss = new WebSocketServer({ noServer: true });

    server.on('upgrade', (req, socket, head) => {
      socket.on('error', () => {});
      try {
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
      this.pub = new Redis(redisUrl, { maxRetriesPerRequest: 3 });
      this.sub = new Redis(redisUrl, { maxRetriesPerRequest: 3 });
      this.sub.psubscribe('krikbuzz:match:*', (err) => {
        if (err) console.error('Redis psubscribe error:', err);
      });
      this.sub.on('pmessage', (_pattern, _channel, message) => {
        try {
          const event = JSON.parse(message) as HubEvent;
          this.deliverLocally(event);
        } catch (err) {
          console.error('Redis message parse error:', err);
        }
      });
      console.log('WsHub connected to Redis pub/sub for multi-instance scaling');
    } catch (err) {
      console.error('Redis init failed, falling back to in-memory hub:', err);
      this.pub = null;
      this.sub = null;
    }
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

    // Replay missed balls in order before switching to live delivery
    try {
      const missed = getBallsSince(this.db, matchId, sinceSeq);
      for (const ball of missed) {
        if (ws.readyState === WebSocket.OPEN && ball.seq > state.lastSentSeq) {
          ws.send(JSON.stringify({ type: 'ball', ...ball }));
          state.lastSentSeq = ball.seq;
        }
      }
      // Drain any live balls that arrived during replay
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
    if (this.pub) {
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
