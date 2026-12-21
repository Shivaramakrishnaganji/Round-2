# Krikbuzz Live — Architecture & Design

## 1. High-Level System Architecture

```mermaid
flowchart LR
    Fans["Mobile / Desktop Fans (React PWA + SW)"] -->|HTTPS REST & WSS /ws| LB["Nginx Reverse Proxy (ip_hash + WS Upgrade)"]

    subgraph AppTier["Stateless Real-Time App Cluster"]
        App1["Node.js + Express + ws Hub (Instance 1)"]
        App2["Node.js + Express + ws Hub (Instance 2)"]
    end

    LB --> App1
    LB --> App2

    App1 <-->|Pub/Sub Events + Sliding RL + Sim Leader Lease| Redis[("Redis 7")]
    App2 <-->|Pub/Sub Events + Sliding RL + Sim Leader Lease| Redis

    App1 -->|ACID Transactions| DB[("PostgreSQL / SQLite WAL")]
    App2 -->|ACID Transactions| DB

    App1 -.->|Async Non-Blocking| LLM["LLM Provider (Gemini / Groq / OpenRouter) + Numeric Guardrail"]
    App2 -.->|Async Non-Blocking| LLM
```

---

## 2. Data Model

All entities live in PostgreSQL (`PostgresStore`) or zero-config local SQLite WAL (`SqliteStore`) behind a unified `DataStore` contract (`server/src/db/types.ts`):

1. **`users`**: `id`, `email` (`UNIQUE`), `name`, `password_hash` (bcrypt), `role` (`'fan' | 'admin'`), `created_at`.
2. **`matches`**: `id` (e.g. `'demo'`), `title`, `short_title`, `venue`, `format`, `overs_limit`, `team_a_json`, `team_b_json`, `status`, `edition`, `current_innings`, `batting_first`, `last_seq`, `simulator_running`, `result_text`.
3. **`balls`**: `id`, `match_id`, `edition`, `seq` (`UNIQUE(match_id, seq)`), `innings`, `over_num`, `ball_in_over`, `batsman`, `non_striker`, `bowler`, `runs`, `extras`, `extra_type`, `is_legal`, `is_wicket`, `wicket_type`, `dismissed_batter`, `fielder`, `total_runs`, `total_wickets`, `overs_display`, `run_rate`, `commentary`, `commentary_source`, `timestamp`.
4. **`predictions`**: `id`, `match_id`, `edition`, `user_id`, `user_name`, `innings`, `over_num`, `bucket` (`'0-5' | '6-10' | '11+'`), `status` (`'pending' | 'scored'`), `actual_runs`, `actual_bucket`, `points` (`10 | 3 | 0`), `UNIQUE(match_id, edition, user_id, innings, over_num)`.
5. **`chat_messages`**: `id`, `match_id`, `user_id`, `user_name`, `user_role`, `text`, `created_at`.
6. **`innings_summaries`**: `id`, `match_id`, `edition`, `innings`, `batting_team`, `bowling_team`, `runs`, `wickets`, `overs`, `summary`, `highlights_json` (3 highlights), `source`, `UNIQUE(match_id, edition, innings)`.
7. **`push_subscriptions`**: `id`, `endpoint` (`UNIQUE`), `p256dh`, `auth`, `match_id`, `created_at`.

### Why `seq` + `edition`?
The `demo` match loops infinitely when both innings complete. Resetting `seq` back to `1` would break reconnecting clients holding `since=72`. Instead, `seq` increments **monotonically forever** inside a DB transaction (`SELECT ... FOR UPDATE` / `BEGIN IMMEDIATE`), while `edition` increments per match loop so scorecards and prediction slots start fresh without breaking WebSocket catch-up!

---

## 3. Walkthrough Deep-Dives

### A. How a Reconnecting Fan Gets Missed Balls (Without Gaps or Duplicates)

A naive reconnect implementation queries `SELECT * FROM balls WHERE seq > since` first and subscribes to live broadcasts afterward. Any ball published between the DB read and room registration is **silently lost**. Conversely, subscribing first and streaming live frames during the DB replay causes **out-of-order or duplicate balls**.

`WsHub` (`server/src/realtime/wsHub.ts`) solves this race condition deterministically:

```mermaid
sequenceDiagram
    participant C as Reconnecting Client (?since=42)
    participant W as WsHub
    participant R as PubSub / Room
    participant D as Persistent DB

    C->>W: Connect /ws?matchId=demo&since=42
    W->>R: Register client in replaying=true mode (buffer=[])
    Note over R,W: Live ball seq=46 arrives -> pushed to client.buffer
    W->>D: SELECT * FROM balls WHERE seq > 42 ORDER BY seq ASC
    D-->>W: Returns balls 43, 44, 45
    W-->>C: Send ball 43, 44, 45 (lastDeliveredSeq = 45)
    W-->>C: Send snapshot + chat
    W->>W: Drain buffer where seq > lastDeliveredSeq (sends 46)
    W->>W: Set replaying=false
```

1. Register socket in the room **immediately** with `replaying = true` and `lastDeliveredSeq = since`.
2. Any live event arriving during replay is queued into `client.buffer`.
3. Replay all persisted balls `seq > since` in strict ascending order.
4. Send initial `snapshot`, drain `client.buffer` skipping any `seq <= lastDeliveredSeq` (deduplication), then switch to direct live fan-out (`replaying = false`).
5. On the client (`useMatchSocket.ts`), `lastSeqRef` tracks the highest seen `seq` and reconnects with exponential backoff and `window.addEventListener('online')`.

---

### B. How We Stop the AI From Inventing Stats

Both live commentary (`M6a`) and "Ask the Match" (`M6b`) enforce strict data grounding in `server/src/services/aiService.ts`:

1. **Zero-Blocking Commentary (`M6a`)**: Every ball is written and broadcast in `< 20ms` with a deterministic template line constructed strictly from the ball fields (`batsman`, `bowler`, `runs`, `extras`, `wicketType`, `totalRuns`, `totalWickets`). When an LLM key is configured, an async background task sends **only that single ball JSON** to the LLM, checks that all numbers in the output exist in the ball payload (`verifyNumbersGrounded`), and emits a non-blocking `commentary_update` event.
2. **Two-Layer Grounded Q&A (`M6b`)**:
   - **Deterministic Analytics (`buildMatchFactSheet`)**: Aggregates the complete live match JSON directly from persisted `balls` (batters, bowlers, extras, fall of wickets, overs breakdown, top scorer, leading wicket-taker).
   - **Out-of-Scope Gate**: Explicitly rejects queries outside stored match data (weather, pitch, stadium attendance, career averages, future winner predictions).
   - **Post-Generation Numeric Factuality Verifier (`verifyNumbersGrounded`)**: Every numeric token in an LLM reply is checked against `extractAllowedNumbersFromFactSheet(factSheet)`. If the LLM invents or guesses any number not present in DB facts, the response is discarded and replaced by the verified deterministic answer.

---

### C. Key Engineering Trade-Offs

| Decision | Choice Made | Alternative Considered | Trade-off Rationale |
|---|---|---|---|
| **Single-origin server** | Express serves built Vite PWA + `/api/*` + `/ws` on one host/port | Separate Vercel SPA + Render API | Eliminates CORS/WS proxy issues and ensures the single live URL satisfies both browser & contract tests |
| **Dual DB support** | `PostgresStore` + zero-config `SqliteStore` (`node:sqlite` WAL) | Postgres-only | Enables production Postgres + Redis scaling while letting developers/tests run immediately without external DB credentials |
| **Simulator coordination** | Redis `SET NX PX` leader lease (`PubSubBus.tryAcquireSimulatorLease`) | Dedicated worker microservice | Prevents duplicate balls across 2+ app instances in G1 while keeping deployment simple (zero extra container needed) |
| **Pre-moderation + rate limit** | Fast regex/normalized pre-filter + LLM moderation, sliding window `5/10s` | LLM-only moderation | Blocks obvious obfuscated abuse in `<1ms` even without external LLM latency, and releases RL tokens on `422` so moderation doesn't shrink valid chat quota |

---

## 4. What Breaks First at 100,000 Fans?

At **100,000 concurrent fans** watching one match (`demo`):

1. **First bottleneck — Single Node process WebSocket fan-out & memory/FD limits**:
   - 100k TLS + WebSocket connections consume ~2–4 GB RAM and exceed a single process's event-loop serialization/socket write budget (`100k * 1KB` = `100 MB` egress per ball = `800 Mbps` burst every 2.4s from one core).
   - **Mitigation**: Scale horizontally behind L4/L7 load balancers across ~10–20 WS edge nodes (5k–10k connections/node) subscribing to Redis Pub/Sub (or Kafka/NATS JetStream for higher fan-out throughput), and broadcast lightweight `ball` deltas instead of duplicating the full `inningsData` scorecard inside every ball frame!
2. **Second bottleneck — Reconnect "Thundering Herd" on DB (`GET /balls` & `WS ?since=`)**:
   - If a mobile tower blips and 20,000 fans reconnect at the exact same second with `?since=42`, 20,000 concurrent `SELECT * FROM balls WHERE seq > 42` queries will saturate PostgreSQL connections.
   - **Mitigation**: Cache the match's ball stream (a Redis Sorted Set `ZRANGEBYSCORE match:demo:balls (since +inf` or CDN edge cache for `?since=` chunks) so DB is hit **once per ball write**, never per reconnecting fan!
3. **Third bottleneck — Scorecard recomputation & DB connection pool**:
   - Recomputing full batting/bowling tables from all balls on every read or ball write grows $O(N)$ per match.
   - **Mitigation**: Maintain materialized/cached `MatchSnapshot` in Redis updated incrementally on each ball append, plus PgBouncer in front of PostgreSQL.
