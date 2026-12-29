# Krikbuzz Live

A real-time, mobile-first cricket match centre with AI commentary, grounded Q&A ("Ask the Match"), over-by-over predictions, live leaderboard, moderated fan chat, and live multi-sport scoreboards.

## Live Deployment

- **Current Live URL (Render):** https://krikbuzz-live-jm47.onrender.com
- **Deployment Note:** Originally deployed on Fly.io (`https://krikbuzz-live-dipesh.fly.dev/`), which was suspended after the Fly.io trial ended. Re-deployed to Render's free Docker tier using [render.yaml](render.yaml) (note: Render free tier sleeps after 15 minutes of inactivity and wakes on the first request; without a paid disk, SQLite state resets on container restarts/redeploys).

## Features Status

| ID | Feature | Status | Notes |
| --- | --- | --- | --- |
| M1 | Auth & Roles (`fan`, `admin`) | Done | JWT Bearer auth, async bcrypt, server-enforced roles (`JWT_SECRET` required in production) |
| M2 | Live Feed & Scorecard | Done | Sequenced balls (`seq`), cycle-scoped scorecard cache, legal-ball overs, run rate, batters & bowlers |
| M3 | Realtime WS + Replay | Done | `/ws?matchId=<id>&since=<seq>` replays `match_reset` + missed balls in order before live |
| M4 | Over Predictions & Leaderboard | Done | `0-5`, `6-10`, `11+`, locked on over start, cycle-scoped, `10`/`3`/`0` scoring |
| M5 | Fan Chat + Rate Limit + Moderation | Done | 5 msg / 10s (HTTP 429, counts blocked messages too), rule + AI moderation (HTTP 422), Redis-ready |
| M6 | AI Commentary & Ask the Match | Done | Non-blocking commentary + deterministic-first & numeric-verified Q&A (`Gemini -> Groq -> OpenRouter` fallback) |
| M7 | Mobile-First UI & Accessibility | Done | Modular React UI, ErrorBoundary, loading/empty/error states, ARIA `tabpanel` & keyboard navigation |
| G1 | Redis Pub/Sub Scaling & Leader Lock | Done | Optional `REDIS_URL` for multi-instance WS fan-out, shared rate limits, and simulator leader election |
| G2 | AI Innings Summary | Done | 3 grounded highlights when an innings ends (async after synchronous state transition) |
| Bonus | PWA Offline + Wicket Alerts + Voice Ask | Done | 192/512px icons, safe navigation-only SW fallback, Notification API, Web Speech API |

## Quick Setup

1. **Prerequisites**: Node.js `>= 24` LTS (stable `node:sqlite`) and npm `>= 10`.
2. **Environment**:
   ```bash
   cp .env.example .env
   ```
   Set `JWT_SECRET` (mandatory when `NODE_ENV=production`). Optionally set `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, and `REDIS_URL`.
3. **Install & Run**:
   ```bash
   npm ci
   npm --prefix server ci
   npm --prefix client ci
   npm run build
   npm start
   ```
   For development with hot reload:
   ```bash
   npm run dev
   ```
4. **Lint & Test**:
   ```bash
   npm run lint
   npm test
   ```

## Demo Logins (Development Only)

Default demo users are seeded only when `SEED_DEMO_USERS=true` (enabled in development, disabled in production by default):

| Role | Email | Password |
| --- | --- | --- |
| Fan | `fan@krikbuzz.live` | `Fan@1234` |
| Admin | `admin@krikbuzz.live` | `Admin@1234` |

## API Contract & Endpoints

- `GET /api/health` → `{ "status": "ok" }` (verifies SQLite connectivity)
- `GET /api/metrics` → DB, Redis, WS client count, request/error counters, uptime
- `POST /api/auth/signup` `{ email, password, name }` → `{ token, user }`
- `POST /api/auth/login` `{ email, password }` → `{ token, user }`
- `GET /api/auth/me` (Bearer token) → `{ user }`
- `GET /api/matches`
- `GET /api/matches/:id` → `{ match, inningsSummaries }`
- `GET /api/matches/:id/balls?since=<seq>` → `{ balls: [...] }`
- `WS /ws?matchId=<id>&since=<seq>` → `{ type: "ball", seq, ... }`
- `POST /api/matches/:id/predictions` `{ innings, over, bucket }`
- `GET /api/matches/:id/predictions` (Bearer token)
- `GET /api/matches/:id/leaderboard`
- `GET /api/matches/:id/chat` & `POST /api/matches/:id/chat` `{ text }`
- `POST /api/matches/:id/ask` `{ question, selectedMatchTitle?, selectedMatchId? }` → `{ answer }`
- `POST /api/matches/:id/simulate` (Admin only)
- `GET /api/live-scores` & `GET /api/live-scores/:id` (live ESPNcricinfo & ESPN scoreboard feeds)

## AI Usage Log

- Used an AI coding assistant to scaffold and iteratively harden the TypeScript Express/WebSocket backend, React/Tailwind PWA frontend, contract tests, CI workflow, and documentation.
- All business logic, SQLite queries, WebSocket replay buffering, cycle-scoped prediction locking/scoring, rate limiting, and AI grounding guardrails were verified with automated tests (`npm test`).
