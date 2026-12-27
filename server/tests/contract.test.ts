import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import request from 'supertest';
import { WebSocket } from 'ws';
import { getDb, resetDbInstance } from '../src/db.js';
import { WsHub } from '../src/wsHub.js';
import { MatchSimulator } from '../src/simulator.js';
import { createApp } from '../src/app.js';
import { calculatePredictionPoints, getBucketForRuns, getMatchInfo } from '../src/matchEngine.js';
import { parseCricinfoRss } from '../src/liveFeed.js';
import { RateLimiter } from '../src/rateLimit.js';

const MOCK_RSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
  <item>
    <title>India 169/5 * v Sri Lanka 168/8</title>
    <link>http://www.cricinfo.com/ci/engine/match/1529238.html?CMP=OTC-RSS</link>
    <guid>http://www.cricinfo.com/ci/engine/match/1529238.html</guid>
  </item>
  <item>
    <title>Bengal 351/5 * v Keralam</title>
    <link>http://www.cricinfo.com/ci/engine/match/1546889.html?CMP=OTC-RSS</link>
    <guid>http://www.cricinfo.com/ci/engine/match/1546889.html</guid>
  </item>
</channel></rss>`;

describe('Krikbuzz Live Contract & Realtime Suite', () => {
  let server: http.Server;
  let baseUrl: string;
  let wsBaseUrl: string;
  let hub: WsHub;
  let simulator: MatchSimulator;
  let db: ReturnType<typeof getDb>;
  let fanToken: string;
  let adminToken: string;
  const originalFetch = global.fetch;

  before(async () => {
    // Mock external HTTP calls (ESPN + LLM) so tests are fast and offline-safe
    global.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('static.cricinfo.com')) {
        return new Response(MOCK_RSS, { status: 200 });
      }
      if (url.includes('site.api.espn.com')) {
        return new Response(JSON.stringify({ events: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: 'mocked' }), { status: 503 });
    }) as typeof fetch;

    resetDbInstance();
    db = getDb(':memory:');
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
    global.fetch = originalFetch;
    simulator.stop();
    hub.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('GET /api/health and /api/metrics return ok', async () => {
    const res = await request(baseUrl).get('/api/health');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { status: 'ok' });

    const metrics = await request(baseUrl).get('/api/metrics');
    assert.equal(metrics.status, 200);
    assert.equal(metrics.body.db, 'connected');
  });

  it('parseCricinfoRss classifies international and domestic matches', () => {
    const parsed = parseCricinfoRss(MOCK_RSS, '2026-12-27T00:00:00Z');
    assert.equal(parsed.length, 2);
    assert.equal(parsed[0].category, 'international');
    assert.equal(parsed[0].id, 'live-1529238');
    assert.equal(parsed[1].category, 'domestic');
  });

  it('M1: signup, login, /api/auth/me, and server-side role enforcement', async () => {
    const signup = await request(baseUrl)
      .post('/api/auth/signup')
      .send({ email: 'testfan@example.com', password: 'Password123', name: 'Test Fan' });
    assert.equal(signup.status, 201);
    assert.equal(signup.body.user.role, 'fan');
    fanToken = signup.body.token;

    const me = await request(baseUrl)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${fanToken}`);
    assert.equal(me.status, 200);
    assert.equal(me.body.user.email, 'testfan@example.com');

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

  it('M5: chat moderation (422) counts toward rate limit (429), and RateLimiter window expires', async () => {
    // 1 blocked message + 4 allowed messages = 5 attempts -> 6th returns 429
    const abused = await request(baseUrl)
      .post('/api/matches/demo/chat')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ text: 'you are a bastard' });
    assert.equal(abused.status, 422);

    for (let i = 1; i <= 4; i++) {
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

    // Unit test RateLimiter window expiry
    const rl = new RateLimiter(() => null);
    assert.equal((await rl.consume('u1', 1, 80)).allowed, true);
    assert.equal((await rl.consume('u1', 1, 80)).allowed, false);
    await new Promise((r) => setTimeout(r, 100));
    assert.equal((await rl.consume('u1', 1, 80)).allowed, true);
  });

  it('M6: Ask the Match answers from stored data, enforces length cap, and refuses unanswerable questions', async () => {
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

    const tooLong = await request(baseUrl)
      .post('/api/matches/demo/ask')
      .send({ question: 'a'.repeat(305) });
    assert.equal(tooLong.status, 400);

    const refuseWeather = await request(baseUrl)
      .post('/api/matches/demo/ask')
      .send({ question: 'What is the weather at the stadium?' });
    assert.equal(refuseWeather.status, 200);
    assert.ok(refuseWeather.body.answer.toLowerCase().includes('stored'));
  });

  it('Innings transition & cycle reset replay match_reset and allow cycle 2 predictions', async () => {
    const preResetSeq = getMatchInfo(db, 'demo', true)!.latestSeq;
    // Step through 2 full innings (5 overs * 6 balls * 2 = 60 legal balls, plus any extras)
    let safety = 0;
    let reachedCycle2 = false;
    while (safety < 160) {
      safety += 1;
      simulator.stepMatch('demo');
      const info = getMatchInfo(db, 'demo', true)!;
      if (info.cycle >= 2) {
        reachedCycle2 = true;
        break;
      }
    }
    assert.equal(reachedCycle2, true, 'Match should advance to cycle 2 after 2 innings');

    // Reconnecting client from preResetSeq must receive match_reset before new cycle balls
    const events: string[] = [];
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(`${wsBaseUrl}/ws?matchId=demo&since=${preResetSeq}`);
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString()) as { type: string };
        events.push(msg.type);
        if (msg.type === 'match_reset') {
          ws.close();
          resolve();
        }
      });
      ws.on('error', reject);
      setTimeout(() => {
        ws.close();
        resolve();
      }, 800);
    });
    assert.ok(events.includes('match_reset'), 'Reconnect across cycle boundary must replay match_reset');

    // Cycle 2 allows fresh prediction for over 2 even though user predicted over 2 in cycle 1
    const cycle2Pred = await request(baseUrl)
      .post('/api/matches/demo/predictions')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ innings: 1, over: 2, bucket: '11+' });
    assert.equal(cycle2Pred.status, 201);
  });

  it('New features: Share card SVG/OG, Next-ball predictions, Leagues, Polls, Reactions, Ask source, Admin manual ball', async () => {
    const svgRes = await request(baseUrl).get('/api/matches/demo/share-card.svg');
    assert.equal(svgRes.status, 200);
    const svgText = Buffer.isBuffer(svgRes.body) ? svgRes.body.toString('utf8') : String(svgRes.text || '');
    assert.ok(svgText.includes('<svg'));

    const ogRes = await request(baseUrl).get('/share/demo');
    assert.equal(ogRes.status, 200);
    assert.ok(ogRes.text.includes('og:image'));

    const bpRes = await request(baseUrl)
      .post('/api/matches/demo/ball-predictions')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ outcome: '4' });
    assert.equal(bpRes.status, 201);

    const manualBall = await request(baseUrl)
      .post('/api/matches/demo/balls/manual')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ runsOffBat: 4 });
    assert.equal(manualBall.status, 201);

    const askWhy = await request(baseUrl)
      .post('/api/matches/demo/ask')
      .send({ question: 'Why did the last over cost so much?' });
    assert.equal(askWhy.status, 200);
    assert.ok(typeof askWhy.body.source === 'string' && askWhy.body.source.includes('from balls'));
    assert.ok(Array.isArray(askWhy.body.followUps));

    const leagueRes = await request(baseUrl)
      .post('/api/leagues')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ name: 'Friends XI' });
    assert.equal(leagueRes.status, 201);
    assert.ok(leagueRes.body.league.code);

    const pollRes = await request(baseUrl)
      .post('/api/matches/demo/polls')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ question: 'Who wins?', options: ['IND', 'AUS'] });
    assert.equal(pollRes.status, 201);
    const pollId = pollRes.body.polls[0].id;

    const voteRes = await request(baseUrl)
      .post(`/api/matches/demo/polls/${pollId}/vote`)
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ optionIndex: 0 });
    assert.equal(voteRes.status, 200);
    assert.equal(voteRes.body.polls[0].counts[0], 1);

    const fixRes = await request(baseUrl).get('/api/fixtures');
    assert.equal(fixRes.status, 200);
    assert.ok(Array.isArray(fixRes.body.upcoming));

    const stRes = await request(baseUrl).get('/api/standings');
    assert.equal(stRes.status, 200);
    assert.ok(Array.isArray(stRes.body.table) && stRes.body.table.length > 0);

    const remRes = await request(baseUrl)
      .post('/api/reminders')
      .send({ matchId: 'live-1529238', matchTitle: 'India vs Sri Lanka' });
    assert.equal(remRes.status, 201);

    const playerRes = await request(baseUrl).get('/api/matches/demo/players/Rohit%20Sharma?vs=Arshdeep%20Singh');
    assert.equal(playerRes.status, 200);
    assert.equal(playerRes.body.player.name, 'Rohit Sharma');

    const hlRes = await request(baseUrl).get('/api/matches/demo/highlights');
    assert.equal(hlRes.status, 200);
    assert.ok(Array.isArray(hlRes.body.moments));

    const roomRes = await request(baseUrl)
      .post('/api/rooms')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ matchId: 'demo', name: 'Test Party' });
    assert.equal(roomRes.status, 201);
    assert.ok(roomRes.body.room.code);

    // Daily Quiz & Streak
    const quizRes = await request(baseUrl).get('/api/quiz/today');
    assert.equal(quizRes.status, 200);
    assert.equal(quizRes.body.questions.length, 3);
    const quizSub = await request(baseUrl)
      .post('/api/quiz/submit')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({ answers: {} });
    assert.equal(quizSub.status, 200);
    assert.equal(quizSub.body.streak, 1);

    // Fantasy Cricket salary cap
    const overCap = await request(baseUrl)
      .post('/api/fantasy/team')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({
        players: ['Rohit Sharma', 'Virat Kohli', 'Suryakumar Yadav', 'Jasprit Bumrah', 'Travis Head'],
        captain: 'Virat Kohli',
        viceCaptain: 'Rohit Sharma',
      });
    assert.equal(overCap.status, 400);

    const validCap = await request(baseUrl)
      .post('/api/fantasy/team')
      .set('Authorization', `Bearer ${fanToken}`)
      .send({
        players: ['Rishabh Pant', 'Arshdeep Singh', 'Josh Hazlewood', 'Mitchell Starc', 'Pat Cummins'],
        captain: 'Rishabh Pant',
        viceCaptain: 'Arshdeep Singh',
      });
    assert.equal(validCap.status, 201);

    // Rewards catalog & Analytics
    const rewardsRes = await request(baseUrl).get('/api/rewards');
    assert.equal(rewardsRes.status, 200);
    assert.ok(rewardsRes.body.catalog.length >= 3);

    const evRes = await request(baseUrl)
      .post('/api/analytics/event')
      .send({ eventName: 'tab_view:fantasy', variant: 'A' });
    assert.equal(evRes.status, 201);
  });
});
