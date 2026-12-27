# Krikbuzz Live — Architecture

## System Overview

```mermaid
flowchart LR
  Client["Mobile PWA Client (React + WS + SW)"] -->|REST /api/*| Express["Express API Server"]
  Client <-->|"WS /ws?matchId=demo&since=seq"| WsHub["WebSocket Hub"]
  Simulator["Leader-Elected Ball Simulator (2.5s)"] -->|"Persist ball + seq + cycle"| SQLite[("SQLite (node:sqlite WAL on /data)")]
  Simulator -->|"Publish ball event"| WsHub
  Simulator -->|"Async non-blocking"| AI["AI Service (Gemini -> Groq -> OpenRouter -> Fallback)"]
  AI -->|"Update commentary"| WsHub
  WsHub <-->|"Optional G1 Pub/Sub + Rate Limit + Leader Lock"| Redis[("Redis")]
  Express <--> SQLite
  Express --> AI
  Express -->|"Live external feeds (cached)"| ESPN["ESPNcricinfo / ESPN"]
```

## Data Model

- **`users`**: `id`, `email` (unique), `password_hash`, `name`, `role` (`fan` | `admin`), `created_at`.
- **`matches`**: `id` (`demo`), `title`, `team_a`, `team_b`, `status` (`live` | `innings_break` | `completed`), `current_innings`, `max_overs`, `target_runs`, `cycle`, `last_seq`, `last_reset_seq`, `created_at`.
- **`balls`**: `id`, `match_id`, `seq` (unique per match, monotonically increasing across cycles), `cycle`, `innings`, `over_num`, `ball_in_over`, `batsman`, `non_striker`, `bowler`, `runs_off_bat`, `extras`, `extra_type`, `is_legal`, `is_wicket`, `wicket_type`, `dismissed_player`, `total_runs`, `total_wickets`, `legal_balls`, `commentary`, `created_at`.
- **`predictions`**: `id`, `match_id`, `user_id`, `cycle`, `innings`, `over_num`, `bucket` (`0-5` | `6-10` | `11+`), `points_awarded`, `created_at` with `UNIQUE(match_id, user_id, cycle, innings, over_num)`.
- **`chat_messages`**: `id`, `match_id`, `user_id`, `user_name`, `user_role`, `text`, `created_at`.
- **`innings_summaries`**: `id`, `match_id`, `innings`, `cycle`, `batting_team`, `total_runs`, `total_wickets`, `overs`, `highlights_json`, `created_at`.

## Key Design Decisions & Walkthrough Notes

### 1. Reconnect Replay Without Missing or Duplicating Balls
- Every delivery is assigned a strictly increasing integer `seq` per match (`MAX(balls.seq, matches.last_seq) + 1`). Even when `demo` advances to a new `cycle`, `seq` never resets and `last_reset_seq` records the boundary.
- When a client connects to `/ws?matchId=<id>&since=<seq>`, `WsHub` checks if `since < last_reset_seq`; if so, it sends `match_reset` first so the client clears stale cycle balls before replaying new ones.
- It streams all missed balls (`seq > since`) in order, drains any `liveBuffer` frames that arrived during replay with `ball.seq > lastSentSeq` deduplication, and then switches to live delivery.

### 2. Stopping AI From Inventing Stats
- **Ball Commentary (M6a)**: Never blocks the live feed. The ball is persisted and broadcast immediately with a deterministic template; an optional throttled async LLM call enriches the line using *only* the ball's JSON fields.
- **Ask the Match (M6b)**: Common queries (top scorer, best bowler, run rate, target, boundaries, live match batters/bowlers) are answered deterministically from verified SQLite/live aggregates. Other queries use the configured LLM fallback chain (`Gemini -> Groq -> OpenRouter`) with prompt-injection-resistant instructions and a numeric-grounding post-check (`verifyNumericGrounding`) that rejects any LLM output introducing unverified multi-digit numbers.

### 3. Trade-offs & What Breaks First at 100,000 Fans
- **Trade-off**: Using built-in `node:sqlite` in WAL mode on a persistent Fly.io volume (`/data/krikbuzz.db`) keeps deployment simple, while `REDIS_URL` enables multi-instance WebSocket pub/sub, shared rate limiting, and Redis leader election for the simulator.
- **What breaks first at 100,000 concurrent fans**:
  1. **Single-process WebSocket fan-out & event loop**: Serializing and writing 100k WS frames in one Node.js loop spikes CPU and exceeds file descriptor limits (`ulimit -n`). Fix: shard WS connections across stateless gateway nodes behind a load balancer using Redis pub/sub or NATS/Kafka.
  2. **Reconnect thundering herd**: 100k simultaneous `?since=<seq>` reconnects would saturate SQLite read I/O. Fix: serve hot recent balls from a Redis ring buffer and read replicas.
  3. **SQLite write lock**: Concurrent `POST /chat` and `POST /predictions` writes contend on SQLite's single-writer lock. Fix: migrate to PostgreSQL with PgBouncer.
