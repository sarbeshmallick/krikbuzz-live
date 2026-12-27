# Krikbuzz Live

**AccioJob India AI Open · Mobile-first cricket match centre**

[Open the live demo](https://krikbuzz-live-eyhz.onrender.com) · [Health check](https://krikbuzz-live-eyhz.onrender.com/api/health) · [Architecture and walkthrough answers](ARCHITECTURE.md) · [Test logins](#test-logins)

Krikbuzz Live simulates India vs Australia in two five-over innings. Follow each delivery, predict the next over, compare scores with other fans, chat and ask questions about the game. The simulator starts a fresh match six seconds after the result. All cricket statistics come from stored deliveries.

## Evaluator quick tour

1. Open the [match centre](https://krikbuzz-live-eyhz.onrender.com). Tap the player strip to inspect batting and bowling figures.
2. Sign in as a fan and pick the next open over in **Predict**. The first legal ball locks the pick. After six legal balls, check the points and leaderboard.
3. Ask **“Who is the top scorer?”**, then **“What is the weather?”**. The first uses match facts and the second demonstrates an out-of-scope refusal.
4. Open a separate browser profile as admin. Trigger a wide, then a four. Watch the score advance on both clients while the wide leaves the legal-ball count unchanged. Admin controls affect the shared demo.
5. Briefly disconnect the fan tab, then reconnect. Look for the catch-up message. At the innings break, check the recap and three highlights.

## Test logins

These are the public demo defaults in [`.env.example`](.env.example). Evaluators can also choose **Sign in → Sign Up** to create a fresh fan. Signup always assigns `fan`.

| Role | Email | Demo password | Seed variables |
| --- | --- | --- | --- |
| Fan | `fan@krikbuzz.live` | `Fan@Krikbuzz2026` | `DEMO_FAN_EMAIL`, `DEMO_FAN_PASSWORD` |
| Admin | `admin@krikbuzz.live` | `Admin@Krikbuzz2026` | `ADMIN_EMAIL`, `ADMIN_PASSWORD` |

**For production**, replace both demo passwords and `JWT_SECRET` before first startup. Startup creates missing users by email. Changing an environment variable does not rotate an existing user's password or role. Rotate existing demo credentials separately or provision a clean database.

## Feature Status

| Milestone | Status | What to verify |
| --- | --- | --- |
| M1 · Service, persistence and authentication | Done | Same-origin app, startup migrations, seed accounts, bcrypt, JWT and admin enforcement |
| M2 · Live feed and scoring | Done | Two innings, legal-ball overs, wickets, extras, player statistics, target, resets and rolling retention |
| M3 · Real-time delivery | Done | Raw WebSocket rooms, heartbeat, ordered replay of retained balls, deduplication and reconnect feedback |
| M4 · Predictions and leaderboard | Done | One pick per user/over/cycle, first-legal-ball locking and automatic settlement of completed overs |
| M5 · Fan chat | Done | Chronological history, live posts, five attempts per ten seconds, local and optional model moderation |
| M6 · Grounded AI | Done | Immediate commentary, asynchronous upgrades, Ask with numeric checks, SQL answers and refusals |
| M7 · Mobile client and usability | Done | Sticky scoreboard, responsive dashboard, accessible tabs/dialogs, status announcements, retry and expiry handling |
| G1 · Distributed fan-out | Partial | Single-instance deployment and local 55-client test. [Multi-instance design](ARCHITECTURE.md) documented. Redis and distributed simulator ownership remain planned. |
| G2 · Innings recap | Done | One stored summary with three distinct highlights per innings, HTTP retrieval and live notification |

### Optional extras and planned work

| Item | Status | Evidence or next step |
| --- | --- | --- |
| Optional · Admin delivery controls | Done | Force a wide, no-ball, four, six or wicket from the admin panel. The endpoint also accepts dot and single. |
| Optional · Degraded operation | Done | Cached score on reload, provider budgets, failover and deterministic operation without model keys |
| Optional · Match insights | Done | Filter boundaries and wickets, expand the scorecard and retrieve recaps by cycle number |
| Distributed delivery and durable AI jobs | Planned | Dedicated simulator leader, Redis room fan-out and Kafka or Redis Streams workers |
| Large-scale validation | Planned | Load and failure tests for 100,000 connections before any capacity claim |

## Tech stack and deployment

| Layer | Implementation |
| --- | --- |
| Client | React 19, TypeScript, Vite, Tailwind CSS, Lucide and locally bundled fonts |
| Service | Node.js, Express 5, raw `ws` WebSockets, Zod, bcryptjs, jsonwebtoken and native `fetch` |
| Data | PostgreSQL via `pg.Pool`. The submission uses Supabase Postgres through its pooler. |
| Hosting | One Render web service serves the SPA, API and WebSocket upgrade. UptimeRobot monitors availability. |
| Verification | Vitest, Supertest, PGlite for isolated PostgreSQL tests, native PostgreSQL 18 smoke checks and Chrome browser QA |

[`client/src`](client/src) holds the app, [`src/server`](src/server) the service and [`src/shared`](src/shared) the shared types and validation contracts. Run a single application instance. Each process starts its own match timer.

## Local setup

Use Node.js **22.13 or later** with npm and an empty PostgreSQL database. The verification environment used Node.js 24.18.1 on Windows. Run the following from the repository root in PowerShell.

### 1. Install and configure

```powershell
npm.cmd ci
if (-not (Test-Path -LiteralPath .env)) { Copy-Item .env.example .env }
```

- **Local PostgreSQL** — Create a database named `krikbuzz`, for example with `createdb -U postgres krikbuzz`. Set `DATABASE_URL` to the connection URI for a user allowed to create and alter tables and indexes.
- **Supabase alternative** — Copy the Postgres connection URI from the project's Connect panel. Use the pooler username, host and port from the **same** connection string. Replace its password placeholder with the URL-encoded database password. The project HTTP URL and API keys cannot substitute for the database URI.
- Set a private `JWT_SECRET`, two distinct seed emails and both seed passwords. For a key-free run use `LLM_PROVIDER=none`. Store secrets only in ignored local configuration or the hosting environment. Never include `.env` in a submission archive.
- The [remote pool configuration](src/server/db.ts) uses TLS with certificate verification disabled. Configure trusted certificate verification before using sensitive production data.

### 2. Run locally

```powershell
npm.cmd run dev
```

Open [localhost:4000](http://localhost:4000). The server applies the schema, seeds missing rows and starts the simulator. Vite runs as Express middleware with hot reload disabled. Refresh after editing the client. In another terminal, check the running process.

```powershell
Invoke-RestMethod http://localhost:4000/api/health
Invoke-RestMethod http://localhost:4000/api/matches
```

### 3. Test and run the production build

Stop the development process first so the same port and simulator are not running twice. A production build must install dev dependencies for TypeScript and Vite.

```powershell
npm.cmd test
npm.cmd run test:ws -- --reporter=verbose
npm.cmd run build
npm.cmd start
```

The build compiles the backend to `dist/server`, type-checks the full project and emits the SPA in `dist/client`. On Render use `npm ci --include=dev && npm run build` as the build command and `npm start` as the start command. Use the host-provided `PORT` and configure other variables through the service environment.

## Environment reference

All 20 entries in [`.env.example`](.env.example) are listed below. The example database credentials and JWT placeholder are for setup only. The six required values are the database URL, JWT secret and four seed account fields.

| Variable | Example or default | Purpose |
| --- | --- | --- |
| `PORT` | `4000` | Shared HTTP and WebSocket port |
| `DATABASE_URL` | `postgres://postgres:postgres@localhost:5432/krikbuzz` | Required PostgreSQL connection URI |
| `JWT_SECRET` | `change-me-in-production` | Required signing secret for 24-hour tokens. Replace this placeholder. |
| `LLM_PROVIDER` | `gemini` | Primary provider. Choose `gemini`, `groq` or `none`. |
| `LLM_FALLBACK_PROVIDER` | `groq` | Alternate provider for one retry. Use `none` to disable the alternate. |
| `COMMENTARY_RPM` | `6` | Combined commentary attempt ceiling per rolling minute, including retries |
| `GEMINI_API_KEY` | Empty | Optional server-side Gemini credential |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Gemini model identifier |
| `GEMINI_RPM` | `5` | Gemini requests per rolling minute |
| `GEMINI_TPM` | `6000` | Gemini estimated tokens per rolling minute |
| `GROQ_API_KEY` | Empty | Optional server-side Groq credential |
| `GROQ_MODEL` | `qwen/qwen3.8-27b` | Groq model identifier |
| `GROQ_RPM` | `5` | Groq requests per rolling minute |
| `GROQ_TPM` | `6000` | Groq estimated tokens per rolling minute |
| `ADMIN_EMAIL` | `admin@krikbuzz.live` | Required admin seed email |
| `ADMIN_PASSWORD` | `Admin@Krikbuzz2026` | Required initial demo admin password |
| `DEMO_FAN_EMAIL` | `fan@krikbuzz.live` | Required fan seed email |
| `DEMO_FAN_PASSWORD` | `Fan@Krikbuzz2026` | Required initial demo fan password |
| `SIM_INTERVAL_MS` | `3000` | Milliseconds between automatic delivery attempts |
| `DEMO_RETENTION_BALLS` | `4000` | Latest demo deliveries retained at cycle reset |

Provider budgets are shared by the AI features within one process. A zero provider limit disables requests to that provider. Estimated usage excludes other services and does not enforce a provider's daily quota.

## Contract Endpoints

Use `demo` for `:id`. Send JSON bodies with `Content-Type: application/json`. Protected routes require `Authorization: Bearer <token>`. Authentication returns `{token,user:{id,email,name,role}}`. Missing or invalid tokens yield 401 and insufficient permissions yield 403. Errors contain `error`, with `reason` added for moderation blocks.

| Method and route | Access | Request and response |
| --- | --- | --- |
| `GET /api/health` | Public | `200 {"status":"ok"}` without a database query |
| `POST /api/auth/signup` | Public | `{email,password,name}` → 201 session. Always creates a fan. Duplicate email → 409. |
| `POST /api/auth/login` | Public | `{email,password}` → 200 session. Invalid credentials → 401. |
| `GET /api/matches` | Public | `{matches}` with fixture metadata and current score fields |
| `GET /api/matches/:id/balls` | Public | `{balls}` ordered by ascending sequence. Omit `since` for the latest 200. `?since=N` returns up to 1,000 rows strictly after N. |
| `POST /api/matches/:id/simulate` | Admin | `{count?,event?}` → `{balls}`. Count 1–12. Events `four`, `six`, `wicket`, `wide`, `noball`, `dot` or `single`. Paused → 409. |
| `POST /api/matches/:id/predictions` | Bearer | `{innings,over,bucket}` → 201 `{prediction}`. Invalid bucket → 400. Duplicate or closed → 409. |
| `GET /api/matches/:id/predictions/me` | Bearer | `{predictions}` for the signed-in user and current cycle |
| `GET /api/matches/:id/leaderboard` | Public | `{leaderboard}` with rank, userId, name, points, exactHits, closeHits and totalScored |
| `GET /api/matches/:id/chat` | Public | `{messages}` with the latest 50 in chronological order |
| `POST /api/matches/:id/chat` | Bearer | `{text}` trimmed to 1–300 characters → 201 `{message}`. Blocked → 422. Rate limit → 429 with `Retry-After` in seconds. |
| `POST /api/matches/:id/ask` | Public | `{question}` trimmed to 1–500 characters → `{answer,grounded,source,factsUsed}`. Refusals add `refused:true`. |
| `GET /api/matches/:id/summaries` | Public | `{summaries}` in innings order, current cycle by default. Use `?cycleNumber=N` for an earlier cycle. |
| `WS /ws?matchId=demo&since=0` | Public | Ordered replay of retained balls followed by live room events. Defaults shown. |

**Scoring.** Predictions use one-based innings and overs. Total runs include extras. Buckets are `0-5`, `6-10` and `11+`. An exact hit earns 10 points, an adjacent range earns 3 and the opposite extreme earns 0. Fans rank by points descending, exact hits descending, then name ascending.

**Events.** A `ball` includes numeric `seq`, delivery fields and the post-delivery `score`. Only balls advance the cursor. A `commentary` update patches an existing sequence. Other notices are `chat`, `prediction_update`, `leaderboard_update`, `innings_summary`, `match_end` and `match_reset`. See [shared feed types](src/shared/feed.ts) and [fan response types](src/shared/fans.ts).

## AI Usage Log

### Development and human review

The project owner designed the single-service architecture, selected the stack and defined the API contracts, cricket rules and acceptance criteria. The owner reviewed each milestone through sequential prompts, configured Render, Supabase and UptimeRobot, managed credentials, corrected the Supabase pooler URI and verified the live deployment.

OpenAI Codex scaffolded the repository, implemented and iterated on the server and mobile UI, wrote tests and documentation, and ran builds, database checks, browser flows and WebSocket measurements. An image generation tool created the stadium backdrop. Runtime match features use the provider configuration below.

### Runtime model use

The [shared helper](src/server/llm.ts) calls **Gemini `gemini-3.5-flash-lite`** first and **Groq `qwen/qwen3.8-27b`** as the configured fallback. These are configuration defaults. Model availability depends on the provider account. The helper skips unconfigured or over-budget providers, validates JSON and can try one alternate after a timeout, HTTP failure or invalid response. Each attempt has a maximum of three seconds within the feature's total deadline.

| Feature | Model input and role | When the model cannot help |
| --- | --- | --- |
| Commentary | One ball and immediate context. Prioritize wickets, boundaries and over endings. | The instant grounded line stays visible. Valid upgrades patch the same ball. |
| Moderation | Local checks first. Eligible text goes to a JSON classifier with a combined 2.5-second deadline. | The local verdict stands. Locally blocked messages never reach a provider. |
| Ask | Question, current-cycle SQL fact sheet and verified answer clauses. Check numbers and associations. | Return `sql-facts` for supported intents or an explicit `refusal`. |
| Innings summary | Completed innings facts and verified recap options. Choose a conclusion and three distinct highlights. | Store a deterministic recap and three highlights. |

## Verification results

| Check | Observed result |
| --- | --- |
| Production build | Passed. Backend and Vite output verified in `dist/`. |
| Full Vitest run | **25/25 passed across 7 files**. Four unit cases (three cricket and one client), eight HTTP/lifecycle contracts, three fan cases, four moderation cases, three grounding cases and three WebSocket cases. |
| Dedicated WebSocket run | **3/3 passed**. These are included in the 25 above. Tested handshake/pong, replay overlap with deduplication and live fan-out. |
| Local fan-out | **55 clients × 3 frames = 165 deliveries in 6 ms** in the dedicated run and 7 ms in the full run. Timed from the first broadcast until every client received all three frames. |
| Live feed with a stalled model | **2.43 ms** from the isolated database response to local WebSocket receipt in the verification run. |
| PostgreSQL 18 | Startup, restart, automatic and forced deliveries, replay, scoring with extras, chat persistence, SQL-only Ask and both three-highlight summaries passed local smoke checks. |
| Chrome browser QA | Passed at 360, 390, 430, 1280 and 1366 px. Checked mobile stickiness, desktop layout, keyboard tabs, Escape, signup/login, session expiry, role-based controls, predictions, chat 422/429, Ask, chase and recap. Forced reconnect replayed three missed balls without duplicates. |
| Hosted health | [Render health endpoint](https://krikbuzz-live-eyhz.onrender.com/api/health) returned `{"status":"ok"}` during submission verification. |

The timing measurements are individual local observations. They exclude Internet latency and do not establish production capacity. Automated provider tests used mocked responses. Chrome QA used an isolated PGlite database with runtime models disabled. Live provider availability was not independently tested in these runs.
