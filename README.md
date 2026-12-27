# Krikbuzz Live

**Krikbuzz Live** is a real-time, mobile-first cricket match centre powered by WebSockets, Redis pub/sub scaling, an always-live looping ball simulator, over-by-over fan predictions, AI-moderated live chat, and grounded AI match commentary & Q&A.

---

## Feature Status

| Requirement | Description | Status |
|---|---|---|
| **M1** | Auth & RBAC (`fan` and `admin` enforced server-side, public signup locked to `fan`) | Implemented & Tested |
| **M2** | Sequenced live feed (`seq`), exact runs/wickets/overs (legal balls only) & run rate | Implemented & Tested |
| **M3** | Sub-second WebSocket fan-out + lossless `?since=<seq>` replay before live events | Implemented & Tested |
| **M4** | Over predictions (`0-5`, `6-10`, `11+`), start-of-over lock, single pick/over, 10/3/0 scoring, live leaderboard | Implemented & Tested |
| **M5** | Real-time fan chat, 5 msgs / 10s sliding-window rate limit (`429`), AI moderation (`422`) | Implemented & Tested |
| **M6 (a)** | 1-line AI ball commentary from ball data only, async & never blocking live feed | Implemented & Tested |
| **M6 (b)** | Grounded "Ask the Match" Q&A from stored stats, numeric guardrail & out-of-scope refusal | Implemented & Tested |
| **M7** | Mobile-first responsive UI, loading/empty/error states, keyboard & screen-reader basics | Implemented & Tested |
| **G1** | Horizontal WebSocket hub scaling across 2+ instances via Redis pub/sub & leader lease | Implemented & Tested |
| **G2** | AI innings summary with 3 highlights emitted when each innings ends | Implemented & Tested |
| **Bonus 1** | Push notifications for wickets (Service Worker + Notification API + optional VAPID Web Push) | Implemented |
| **Bonus 2** | Offline PWA scorecard (Manifest + Service Worker + local scorecard snapshot cache) | Implemented |
| **Bonus 3** | Voice "Ask the Match" (Web Speech API voice input + optional spoken reply) | Implemented |

---

## Quick Start (Local Development)

### Prerequisites
- **Node.js 22+** (tested on Node v26.4.0; uses built-in `node:sqlite` for zero-config local persistence)
- **PostgreSQL 16+** & **Redis 7+** (optional locally, recommended for production / multi-instance G1 scaling)

### 1. Install & Configure
```bash
npm install
cp .env.example .env
```
By default (with `DATABASE_URL` and `REDIS_URL` blank), the server runs immediately with persistent SQLite (`./data/krikbuzz.db` in WAL mode) and in-process pub/sub.  
To use **PostgreSQL** and **Redis**, set `DATABASE_URL` and `REDIS_URL` in `.env`.  
To enable external LLM commentary/moderation/Q&A, set one of `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, or `OPENAI_API_KEY` (otherwise the grounded deterministic cricket AI engine runs automatically with zero external latency or keys required).

### 2. Run in Development
```bash
npm run dev
```
- Web Client (Vite): `http://localhost:5173`
- API & WebSocket Hub: `http://localhost:3000`

### 3. Build & Run Production Single-Origin Server
```bash
npm run build
npm start
```
Serves the React PWA, REST API (`/api/*`), and WebSocket hub (`/ws`) together on `http://localhost:3000`.

### 4. Multi-Instance Scaling with Docker Compose (G1)
```bash
docker compose up --build
```
Starts PostgreSQL, Redis, **two** app instances (`app1`, `app2`), and an Nginx WebSocket-capable load balancer on `http://localhost:3000`.

### 5. Cloud Deployment (Render & Vercel)
- **Single-Origin on Render (Recommended for live link & automated API/WS grading)**:
  - Uses [`render.yaml`](./render.yaml) and [`.node-version`](./.node-version) (`Node 24`).
  - Build Command: `npm install && npm run build` (build tools are in `dependencies` so it succeeds even with `NODE_ENV=production`).
  - Start Command: `npm start`
  - Serves the React PWA (`/`), REST API (`/api/*`), and WebSocket hub (`/ws`) from the same Render URL.
  - Optional external persistence/scaling: set `DATABASE_URL` (Render/Neon/Supabase PostgreSQL; SSL auto-enabled) and `REDIS_URL` (Upstash/Redis).
  - Note on Render Free Tier: instances sleep after 15 minutes of inactivity (~30–50s cold start). The frontend automatically retries during cold starts, or you can point an external uptime ping at `GET /api/health`.
- **Split Vercel Frontend + Render Backend**:
  - Set `VITE_API_BASE_URL=https://<your-render-service>.onrender.com` in Vercel Project Settings → Environment Variables (WS automatically resolves to `wss://<your-render-service>.onrender.com/ws`), then redeploy Vercel.

---

## Environment Variables (`.env.example`)

See [`.env.example`](./.env.example) for the complete annotated configuration:
- `PORT` — HTTP & WebSocket server port (default `3000`)
- `DATABASE_URL` — PostgreSQL connection URL (empty uses persistent `./data/krikbuzz.db`)
- `REDIS_URL` — Redis URL for cross-instance pub/sub, distributed rate limiting, and simulator leader election
- `JWT_SECRET` — Secret used to sign Bearer JWT tokens (**set a strong random string in production**)
- `DEMO_ADMIN_EMAIL` / `DEMO_ADMIN_PASSWORD` — Seeded admin account credentials
- `DEMO_FAN_EMAIL` / `DEMO_FAN_PASSWORD` — Seeded fan account credentials
- `SIMULATOR_ENABLED` / `SIMULATOR_INTERVAL_MS` / `DEMO_OVERS_LIMIT` — Always-live `demo` match loop configuration
- `LLM_PROVIDER` (`auto` | `gemini` | `groq` | `openrouter` | `openai` | `deterministic`) + provider API keys
- `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` — Optional Web Push keys (`npx web-push generate-vapid-keys`)
- `VITE_API_BASE_URL` / `VITE_WS_BASE_URL` — Optional backend URL overrides when hosting the client separately (e.g. on Vercel)

---

## Test Logins (Seeded on Startup)

| Role | Email | Password | Capabilities |
|---|---|---|---|
| **Admin** | `admin@krikbuzz.live` | `AdminPass!2026` | Full fan access + `POST /api/matches/:id/simulate` & Simulator Controls |
| **Fan** | `fan@krikbuzz.live` | `FanPass!2026` | Predictions, Fan Chat, Ask the Match, Leaderboard |

*(You can also sign up any new fan account via the Sign Up modal or `POST /api/auth/signup`; public signup always enforces `role: "fan"` on the server.)*

---

## Required API & WebSocket Contract

- `GET /api/health` → `{ "status": "ok", ... }`
- `POST /api/auth/signup` `{ email, password, name }` → `201` `{ "token": "...", "user": { ... } }`
- `POST /api/auth/login` `{ email, password }` → `200` `{ "token": "...", "user": { ... } }`
- `GET /api/matches` → `{ "matches": [...] }`
- `GET /api/matches/:id/balls?since=<seq>` → `{ "balls": [...] }` (every ball with `seq > since` in order)
- `WS /ws?matchId=<id>&since=<seq>` → JSON messages `{ "type": "ball", "seq": <int>, ... }`
- `POST /api/matches/:id/predictions` `{ innings, over, bucket }` (`0-5` | `6-10` | `11+`, Bearer token required)
- `GET /api/matches/:id/leaderboard` → `{ "leaderboard": [...] }`
- `POST /api/matches/:id/chat` `{ text }` (Bearer token required; `429` over 5 msgs/10s; `422` if moderation blocks abuse)
- `POST /api/matches/:id/ask` `{ question }` → `{ "answer": "...", "grounded": true, "refused": boolean }`
- `POST /api/matches/:id/simulate` (Bearer token with `role: "admin"` required; `401` if unauthenticated, `403` for `fan`)

---

## Testing

```bash
npm run typecheck
npm test
```
Test suites included:
- `tests/unit/cricketEngine.test.ts` — Overs/run-rate math, prediction bucketing/scoring, scorecard aggregation, numeric grounding guardrails
- `tests/contract/apiContract.test.ts` — Health, signup/login/RBAC, sequential balls, prediction locking/scoring, chat 422 moderation & 429 rate-limit, grounded Q&A & refusal, G2 innings summary
- `tests/realtime/websocket.test.ts` — 50-concurrent-client `< 1s` ball fan-out benchmark + mid-stream reconnect replay without gaps or duplicates
- `tests/scaling/redisPubSub.test.ts` — Multi-instance scaling test running 2 server instances connected via live `redis-server` pub/sub

---

## AI Usage Log

- **Development & Architecture Assistance**: Used an AI coding assistant during initial build to scaffold TypeScript modules, Tailwind mobile-first components, Vitest contract/load tests, and documentation; all cricket scoring math, WebSocket replay buffering, SQL transactions, moderation rules, and numeric factuality guardrails were reviewed and verified with automated tests.
- **Runtime AI Design**: Supports Gemini, Groq, OpenRouter, and OpenAI via `LlmClient` (`server/src/services/llmClient.ts`), paired with deterministic, data-grounded engines (`server/src/services/aiService.ts`) so commentary never blocks live delivery and "Ask the Match" strictly verifies every number against the DB-computed `MatchFactSheet`.
