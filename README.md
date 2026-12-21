# Krikbuzz Live

A real-time, mobile-first cricket match centre with AI commentary, grounded Q&A ("Ask the Match"), over-by-over predictions, live leaderboard, and moderated fan chat.

## Features Status

| ID | Feature | Status | Notes |
| --- | --- | --- | --- |
| M1 | Auth & Roles (`fan`, `admin`) | Done | JWT Bearer auth, bcrypt hashing, server-enforced roles |
| M2 | Live Feed & Scorecard | Done | Sequenced balls (`seq`), legal-ball overs, run rate, batters & bowlers |
| M3 | Realtime WS + Replay | Done | `/ws?matchId=<id>&since=<seq>` replays missed balls in order before live |
| M4 | Over Predictions & Leaderboard | Done | `0-5`, `6-10`, `11+`, locked on over start, 10/3/0 scoring |
| M5 | Fan Chat + Rate Limit + Moderation | Done | 5 msg / 10s (HTTP 429), AI/rule moderation (HTTP 422) |
| M6 | AI Commentary & Ask the Match | Done | Non-blocking ball commentary + strictly grounded Q&A with refusals |
| M7 | Mobile-First UI & Accessibility | Done | Responsive dark UI, loading/empty/error states, ARIA & keyboard tabs |
| G1 | Redis Pub/Sub Scaling | Done | Optional `REDIS_URL` multi-instance fan-out |
| G2 | AI Innings Summary | Done | 3 grounded highlights when an innings ends |
| Bonus | PWA Offline + Wicket Alerts + Voice Ask | Done | Service Worker + `localStorage` scorecard cache, Notification API, Web Speech API |

## Quick Setup

1. **Prerequisites**: Node.js `>= 22.5` (uses built-in `node:sqlite`) and npm `>= 10`.
2. **Environment**:
   ```bash
   cp .env.example .env
   ```
   Optionally set `GEMINI_API_KEY` (or `GROQ_API_KEY` / `OPENROUTER_API_KEY`) and `REDIS_URL`. Without an LLM key, the app uses deterministic grounded templates so every endpoint works out of the box.
3. **Install & Run**:
   ```bash
   npm install
   npm --prefix server install
   npm --prefix client install
   npm run build
   npm start
   ```
   For development with hot reload:
   ```bash
   npm run dev
   ```
4. **Run Tests**:
   ```bash
   npm test
   ```

## Test Logins

| Role | Email | Password |
| --- | --- | --- |
| Fan | `fan@krikbuzz.live` | `Fan@1234` |
| Admin | `admin@krikbuzz.live` | `Admin@1234` |

## Required API Contract

- `GET /api/health` → `{ "status": "ok" }`
- `POST /api/auth/signup` `{ email, password, name }` → `{ token, user }`
- `POST /api/auth/login` `{ email, password }` → `{ token, user }`
- `GET /api/matches`
- `GET /api/matches/:id/balls?since=<seq>` → `{ balls: [...] }`
- `WS /ws?matchId=<id>&since=<seq>` → `{ type: "ball", seq, ... }`
- `POST /api/matches/:id/predictions` `{ innings, over, bucket }`
- `GET /api/matches/:id/leaderboard`
- `POST /api/matches/:id/chat` `{ text }`
- `POST /api/matches/:id/ask` `{ question }` → `{ answer }`
- `POST /api/matches/:id/simulate` (Admin only)

## AI Usage Log

- Used an AI coding assistant to scaffold the TypeScript Express/WebSocket backend, React/Tailwind PWA frontend, contract tests, and documentation.
- All business logic, SQLite queries, WebSocket replay buffering, prediction locking/scoring, and AI grounding guardrails were reviewed and verified with automated tests (`npm test`).
