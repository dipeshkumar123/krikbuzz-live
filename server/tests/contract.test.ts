import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import request from 'supertest';
import { WebSocket } from 'ws';
import { getDb, resetDbInstance } from '../src/db.js';
import { WsHub } from '../src/wsHub.js';
import { MatchSimulator } from '../src/simulator.js';
import { createApp } from '../src/app.js';
import { calculatePredictionPoints, getBucketForRuns } from '../src/matchEngine.js';

describe('Krikbuzz Live Contract & Realtime Suite', () => {
  let server: http.Server;
  let baseUrl: string;
  let wsBaseUrl: string;
  let hub: WsHub;
  let simulator: MatchSimulator;
  let fanToken: string;
  let adminToken: string;

  before(async () => {
    resetDbInstance();
    const db = getDb(':memory:');
    server = http.createServer();
    hub = new WsHub(server, db);
    simulator = new MatchSimulator(db, hub);
    const app = createApp(db, hub, simulator);
    server.on('request', app);

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
    wsBaseUrl = `ws://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    simulator.stop();
    hub.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('GET /api/health returns ok', async () => {
    const res = await request(baseUrl).get('/api/health');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { status: 'ok' });
  });

  it('M1: signup, login, and server-side role enforcement', async () => {
    const signup = await request(baseUrl)
      .post('/api/auth/signup')
      .send({ email: 'testfan@example.com', password: 'Password123', name: 'Test Fan' });
    assert.equal(signup.status, 201);
    assert.equal(signup.body.user.role, 'fan');
    assert.equal(typeof signup.body.token, 'string');
    fanToken = signup.body.token;

    const adminLogin = await request(baseUrl)
      .post('/api/auth/login')
      .send({ email: 'admin@krikbuzz.live', password: 'Admin@1234' });
    assert.equal(adminLogin.status, 200);
    assert.equal(adminLogin.body.user.role, 'admin');
    adminToken = adminLogin.body.token;

    const forbidden = await request(baseUrl)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${fanToken}`);
    assert.equal(forbidden.status, 403);

    const unauth = await request(baseUrl).post('/api/matches/demo/simulate');
    assert.equal(unauth.status, 401);
  });

  it('M2 & M3: sequenced balls, since replay, and 50-client WS fan-out under 1s', async () => {
    for (let i = 0; i < 3; i++) {
      const simRes = await request(baseUrl)
        .post('/api/matches/demo/simulate')
        .set('Authorization', `Bearer ${adminToken}`);
      assert.equal(simRes.status, 201);
      assert.equal(simRes.body.ball.seq, i + 1);
    }

    const replayRes = await request(baseUrl).get('/api/matches/demo/balls?since=1');
    assert.equal(replayRes.status, 200);
    assert.deepEqual(
      replayRes.body.balls.map((b: { seq: number }) => b.seq),
      [2, 3]
    );

    const clients: WebSocket[] = [];
    const receivedByClient: number[][] = Array.from({ length: 50 }, () => []);

    await Promise.all(
      Array.from({ length: 50 }, (_, idx) => {
        return new Promise<void>((resolve, reject) => {
          const ws = new WebSocket(`${wsBaseUrl}/ws?matchId=demo&since=1`);
          clients.push(ws);
          const onReplay = (raw: Buffer) => {
            const msg = JSON.parse(raw.toString()) as { type: string; seq: number };
            if (msg.type === 'ball') {
              receivedByClient[idx].push(msg.seq);
              if (receivedByClient[idx].length === 2) {
                ws.off('message', onReplay);
                resolve();
              }
            }
          };
          ws.on('message', onReplay);
          ws.on('error', reject);
        });
      })
    );

    for (const seqs of receivedByClient) {
      assert.deepEqual(seqs, [2, 3]);
    }

    const start = Date.now();
    const waitLive = Promise.all(
      clients.map(
        (ws, idx) =>
          new Promise<void>((resolve) => {
            const handler = (raw: Buffer) => {
              const msg = JSON.parse(raw.toString()) as { type: string; seq: number };
              if (msg.type === 'ball' && msg.seq === 4) {
                receivedByClient[idx].push(msg.seq);
                ws.off('message', handler);
                resolve();
              }
            };
            ws.on('message', handler);
          })
      )
    );

    await request(baseUrl)
      .post('/api/matches/demo/simulate')
      .set('Authorization', `Bearer ${adminToken}`);

    await waitLive;
    const elapsedMs = Date.now() - start;
    assert.ok(elapsedMs < 1000, `Expected <1000ms fan-out, got ${elapsedMs}ms`);

    for (const seqs of receivedByClient) {
      assert.deepEqual(seqs, [2, 3, 4]);
    }

    for (const ws of clients) ws.close();
  });

  it('M4: predictions locking, duplicate guard, and scoring', async () => {
    assert.equal(getBucketForRuns(3), '0-5');
    assert.equal(getBucketForRuns(8), '6-10');
    assert.equal(getBucketForRuns(15), '11+');
    assert.equal(calculatePredictionPoints('6-10', '6-10'), 10);
    assert.equal(calculatePredictionPoints('0-5', '6-10'), 3);
    assert.equal(calculatePredictionPoints('0-5', '11+'), 0);

    const locked = await request(baseUrl)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ innings: 1, over: 1, bucket: '6-10' });
    assert.equal(locked.status, 409);

    const okPred = await request(baseUrl)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ innings: 1, over: 2, bucket: '6-10' });
    assert.equal(okPred.status, 201);

    const dupPred = await request(baseUrl)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ innings: 1, over: 2, bucket: '11+' });
    assert.equal(dupPred.status, 409);

    const lb = await request(baseUrl).get('/api/matches/demo/leaderboard');
    assert.equal(lb.status, 200);
    assert.ok(Array.isArray(lb.body.leaderboard));
  });

  it('M5: chat moderation (422) and rate limiting (429)', async () => {
    const abused = await request(baseUrl)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ text: 'you are a bastard' });
    assert.equal(abused.status, 422);

    for (let i = 1; i <= 5; i++) {
      const ok = await request(baseUrl)
        .post('/api/matches/demo/chat')
        .set('Authorization', `Bearer ${fanToken}`)
        .send({ text: `Go team! message ${i}` });
      assert.equal(ok.status, 201);
    }

    const limited = await request(baseUrl)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ text: 'One too many' });
    assert.equal(limited.status, 429);
  });

  it('M6: Ask the Match answers from stored data and refuses unanswerable questions', async () => {
    const ans = await request(baseUrl)
      .post('/api/matches/demo/ask')
      .send({ question: 'Who is the top scorer?' });
    assert.equal(ans.status, 200);
    assert.equal(typeof ans.body.answer, 'string');
    assert.ok(ans.body.answer.length > 5);

    const rr = await request(baseUrl)
      .post('/api/matches/demo/ask')
      .send({ question: 'What is the current run rate?' });
    assert.equal(rr.status, 200);
    assert.ok(rr.body.answer.toLowerCase().includes('run rate'));

    const liveStatus = await request(baseUrl)
      .post('/api/matches/demo/ask')
      .send({ question: 'is the match live' });
    assert.equal(liveStatus.status, 200);
    assert.ok(liveStatus.body.answer.toLowerCase().includes('live'));

    const liveMatches = await request(baseUrl)
      .post('/api/matches/demo/ask')
      .send({ question: 'tell me current live matches' });
    assert.equal(liveMatches.status, 200);
    assert.ok(!liveMatches.body.answer.toLowerCase().includes('run rate'));

    const refuseWeather = await request(baseUrl)
      .post('/api/matches/demo/ask')
      .send({ question: 'What is the weather at the stadium?' });
    assert.equal(refuseWeather.status, 200);
    assert.ok(refuseWeather.body.answer.toLowerCase().includes('stored'));

    const refuseWinner = await request(baseUrl)
      .post('/api/matches/demo/ask')
      .send({ question: 'which team will win this match?' });
    assert.equal(refuseWinner.status, 200);
    assert.ok(refuseWinner.body.answer.toLowerCase().includes('stored'));
  });
});
