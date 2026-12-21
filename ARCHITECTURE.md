# Krikbuzz Live — Architecture

## System Overview

```mermaid
flowchart LR
  Client["Mobile PWA Client (React + WS + SW)"] -->|REST /api/*| Express["Express API Server"]
  Client <-->|"WS /ws?matchId=demo&since=seq"| WsHub["WebSocket Hub"]
  Simulator["Always-Live Ball Simulator (2.5s)"] -->|"Persist ball + seq"| SQLite[("SQLite (node:sqlite WAL)")]
  Simulator -->|"Publish ball event"| WsHub
  Simulator -->|"Async non-blocking"| AI["AI Service (Gemini / Groq / Fallback)"]
  AI -->|"Update commentary"| WsHub
  WsHub <-->|"Optional G1 Pub/Sub"| Redis[("Redis")]
  Express <--> SQLite
  Express --> AI
```

## Data Model

- **`users`**: `id`, `email` (unique), `password_hash`, `name`, `role` (`fan` | `admin`), `created_at`.
- **`matches`**: `id` (`demo`), `title`, `team_a`, `team_b`, `status`, `current_innings`, `max_overs`, `target_runs`, `cycle`, `last_seq`, `created_at`.
- **`balls`**: `id`, `match_id`, `seq` (unique per match, monotonically increasing), `innings`, `over_num`, `ball_in_over`, `batsman`, `non_striker`, `bowler`, `runs_off_bat`, `extras`, `extra_type`, `is_legal`, `is_wicket`, `wicket_type`, `dismissed_player`, `total_runs`, `total_wickets`, `legal_balls`, `commentary`, `created_at`.
- **`predictions`**: `id`, `match_id`, `user_id`, `innings`, `over_num`, `bucket` (`0-5` | `6-10` | `11+`), `points_awarded`, `created_at` with `UNIQUE(match_id, user_id, innings, over_num)`.
- **`chat_messages`**: `id`, `match_id`, `user_id`, `user_name`, `user_role`, `text`, `created_at`.
- **`innings_summaries`**: `id`, `match_id`, `innings`, `cycle`, `batting_team`, `total_runs`, `total_wickets`, `overs`, `highlights_json`, `created_at`.

## Key Design Decisions & Walkthrough Notes

### 1. Reconnect Replay Without Missing or Duplicating Balls
- Every delivery is assigned a strictly increasing integer `seq` per match (`MAX(balls.seq, matches.last_seq) + 1`). Even when the `demo` match cycles to a new match after 2 innings, `last_seq` ensures `seq` never resets.
- When a client connects to `/ws?matchId=<id>&since=<seq>`, `WsHub` marks the socket as `replaying = true` and maintains `lastSentSeq = since` plus a `liveBuffer`.
- It queries `SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC` and streams all missed balls in order.
- Any live ball broadcast while replay is in progress is appended to `liveBuffer`, then drained in `seq` order with `ball.seq > lastSentSeq` deduplication before switching to `replaying = false`.

### 2. Stopping AI From Inventing Stats
- **Ball Commentary (M6a)**: Never blocks the live feed. The ball is persisted and broadcast immediately with a deterministic template; an optional async LLM call enriches the line using *only* the ball's JSON fields.
- **Ask the Match (M6b)**: `answerMatchQuestion` aggregates exact stats directly from SQLite (`runs`, `wickets`, `overs`, `runRate`, `batsmen`, `bowlers`, `topScorer`, `topWicketTaker`). Questions outside match data (weather, pitch, toss, future outcomes) are refused immediately. When an LLM key is set, only the verified JSON snapshot is passed with a strict zero-extrapolation prompt; without a key, the deterministic resolver answers directly from the verified aggregates.

### 3. Trade-offs & What Breaks First at 100,000 Fans
- **Trade-off**: Using built-in `node:sqlite` in WAL mode keeps deployment zero-dependency and fast for single-node/small-cluster demos, while Redis pub/sub (`REDIS_URL`) enables multi-instance WebSocket fan-out.
- **What breaks first at 100,000 concurrent fans**:
  1. **Single-process WebSocket fan-out & event loop**: Serializing and writing 100k WS frames in one Node.js loop will spike CPU and exceed OS file descriptor limits (`ulimit -n`), pushing delivery latency past 1 second. Fix: shard WS connections across multiple stateless gateway nodes behind a Layer-4/7 load balancer using Redis pub/sub or NATS/Kafka.
  2. **Reconnect thundering herd**: If 100k clients drop and reconnect at once with `?since=<seq>`, 100k simultaneous SQLite queries will saturate disk I/O. Fix: serve hot recent balls (`seq` ring buffer) from Redis/in-memory cache and use Postgres read replicas.
  3. **SQLite write lock**: Single-writer lock under heavy concurrent `POST /chat` and `POST /predictions`. Fix: migrate to PostgreSQL with connection pooling (PgBouncer) and Redis-backed rate limiting.
