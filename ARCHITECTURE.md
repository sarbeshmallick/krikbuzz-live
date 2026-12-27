# Krikbuzz Live architecture

[Submission guide](README.md) · [Live demo](https://krikbuzz-live-eyhz.onrender.com) · [Interface contracts](AGENTS.md)

One Node.js process owns the match clock, write ordering, WebSocket rooms, rate limits and AI work. PostgreSQL owns the durable match history. **Run one application instance** until the simulator and room coordination are separated.

## System diagram

```mermaid
flowchart LR
  C["Mobile or desktop web client"]
  subgraph App["Single Node.js service"]
    H["Express API and static SPA"]
    W["Raw ws hub"]
    S["Ball simulator and per-match queue"]
    F["Score and grounded fallback"]
    A["Async AI worker and recap tasks"]
    L["Shared LLM helper and validators"]
  end
  D[("PostgreSQL")]
  P["Gemini then Groq"]
  C <-->|HTTPS| H
  C <-->|WSS| W
  H -->|admin step or prediction| S
  S --> F
  F -->|atomic delivery write| D
  F -->|after commit| W
  F -.->|after broadcast| A
  A --> L
  H -->|Ask and chat moderation| L
  L <-->|optional JSON requests| P
  A -->|verified upgrades and summaries| D
  A -->|typed notices| W
  W -->|ordered replay| D
  H <-->|queries and writes| D
```

### ASCII fallback

```text
Mobile / desktop browser
   | HTTPS                         | WSS /ws
   v                               v
Express API + SPA ------------> ws room hub <------ replay from PostgreSQL
   | admin / fan writes              ^    ^
   v                                 |    |
Match queue <--- simulator timer     |    |
   | score + grounded line           |    |
   +---> PostgreSQL commit ---> ball +    |
   |                                      |
   +---> async commentary / recap --------+ typed updates
             |                      |
             v                      v
      LLM helper + validators     PostgreSQL
        | Gemini -> Groq           upgrades / summaries
        | local fallback
        + also used by Express for Ask and chat
```

The browser uses relative API paths and the same host for WebSockets. [Express](src/server/http.ts) mounts Vite middleware in development and serves `dist/client` in production. The SPA fallback excludes `/api` and `/ws`. Startup runs [migrations](src/server/schema.ts) and [idempotent seeds](src/server/db.ts) before listening. After startup, health checks need no database round trip.

## From delivery to scoreboard

1. The timer and admin route use the same [per-match promise queue](src/server/matches.ts). Predictions and resets use it too. This orders an incoming pick relative to the first legal delivery of its over.
2. [Cricket calculations](src/server/cricket.ts) replay the current innings in sequence order. A wide or no-ball adds runs and extras without advancing legal balls. Only wides are excluded from balls faced. Thirteen legal balls display as `2.1`. Run rate is `runs × 6 / legalBalls` rounded to two decimals, or zero before the first legal ball.
3. [One PostgreSQL statement](src/server/feed.ts) advances the match, locks or settles affected picks and inserts the ball with its historical score and instant commentary. The first legal ball locks the over. The sixth scores its total including extras. An over cut short by a completed chase or ten wickets earns no settlement.
4. The server broadcasts the committed ball immediately. It schedules commentary and recap work separately. A later commentary failure leaves the original line usable. A client can replay a retained ball's score even after older deliveries have been pruned.
5. Innings one sets a target of first-innings runs plus one. Innings two ends at the target, ten wickets or the over limit. The hub sends `match_end`, waits six seconds, resets innings and target, increments the cycle and sends `match_reset`. A new cycle never resets `seq`.

## Data model

| Table | Identity and relationships | Constraints and access paths |
| --- | --- | --- |
| `users` | UUID, email, bcrypt hash, display name, role | Unique email. Role check allows `fan` and `admin`. |
| `matches` | Text ID, teams, format, status, innings, target, cycle | Primary key `id`. The loop updates the `demo` row in place. |
| `balls` | Global `BIGSERIAL` primary key `seq`, match FK, cycle, innings, delivery, players, extras, wickets, commentary, JSONB score | Indexes `(match_id, seq)` for replay and `(match_id, cycle_number, innings, seq)` for score reconstruction. |
| `predictions` | UUID, match and user FKs, pick, actual runs and points | Unique `(match_id, cycle_number, user_id, innings, over_number)`. Bucket and status checks restrict values. |
| `chat_messages` | UUID, match and user FKs, name snapshot, message, timestamp | Index `(match_id, created_at)`. Timestamp and ID break ordering ties. |
| `innings_summaries` | UUID, match FK, recap text, JSONB highlights | Unique `(match_id, cycle_number, innings)`. Application validation requires three distinct highlights. |

**Retention.** On demo reset, only rows older than the latest `DEMO_RETENTION_BALLS` demo deliveries are deleted. The default is 4,000. Chat is trimmed to the latest 500 rows per match at reset. The chat API returns 50. Predictions and summaries remain cycle-scoped and have no automatic expiry. These controls bound selected tables, not total database size.

## Walkthrough 1. How does a reconnecting fan get missed balls in order?

The key race is a ball arriving between the replay query and subscription. [The hub](src/server/hub.ts) registers interest **before** starting the query.

1. [The client](client/src/useLive.ts) stores its last applied sequence, score and up to 200 balls together in local storage. Reconnection backs off from 750 ms to 30 seconds and sends `/ws?matchId=demo&since=<lastSeq>`. A fresh client uses the current snapshot and recent history.
2. The hub immediately places the socket in the room's `replaying` set with an empty `pendingLiveQueue` and `maxSentSeq = since`. During the query, broadcasts append serialized frames to this socket's queue.
3. PostgreSQL returns all retained rows for that match with `seq > since ORDER BY seq ASC`. WebSocket replay does not use the HTTP page limit. For each ball, the sender skips `seq <= maxSentSeq` and advances the cursor for a sent ball.
4. The hub sorts queued balls by sequence, keeps notices in their slots and applies the same deduplication check. With no intervening `await`, it clears the queue and moves the socket to `live`. The browser also discards repeated ball sequences.
5. Live broadcast serializes once per event and sends to open sockets in that room. The hub checks ping/pong every 25 seconds. Commentary references an existing sequence and never advances the ball cursor.

**Example.** A fan last saw 41. SQL returns 42 and 43 while 43, 45 and 44 queue. The hub sends 42, 43, skips the duplicate 43, then sends 44 and 45. A commentary patch for 42 still applies.

**Guarantee boundary.** Ordering covers retained balls. A global sequence may legitimately skip integers. An offline client cannot recover pruned deliveries. Chat, leaderboard changes and other notices have separate HTTP snapshots and no durable event replay. See [overlap and fan-out tests](tests/ws.test.ts).

## Walkthrough 2. How do we stop AI from inventing statistics?

[Ask](src/server/ask.ts) validates a trimmed question, then [reads one SQL snapshot](src/server/facts.ts) of the match, current-cycle deliveries and summaries. The fact sheet covers both available innings, teams, score, rates, chase equation, batting and bowling figures, extras, recent deliveries, over totals, wickets, partnerships and leaders.

- **Scope first.** The intent rules refuse unsupported questions such as weather, salaries, past tournaments and predictions. A refusal has `grounded: true`, `refused: true` and no supporting facts.
- **Constrain the answer.** The prompt allows only supplied JSON facts and forbids estimates or outside knowledge. The model selects and orders complete statements computed by the server.
- **Check the output.** The [numeric verifier](src/server/grounding.ts) compares whole numeric tokens, including decimal overs, with fact values. The answer must also use approved clauses and include the primary answer. This rejects a correct number attached to the wrong batter.
- **Fail safely.** With invalid output, exhausted quota or unavailable providers, the server returns the deterministic `sql-facts` clauses. Unsupported intents receive a refusal. `factsUsed` identifies the statements shown.

[Commentary](src/server/commentary.ts) uses only the delivery and its immediate context. A six-item queue prioritizes wickets, boundaries and over endings and skips jobs older than nine seconds. Lines must fit 180 characters, stay on one line, contain both players, pass outcome checks and use known numbers. [Summaries](src/server/summaries.ts) select a verified score, conclusion and three distinct highlight options from that innings. A failed generation uses deterministic choices. These checks reduce risk. Free-text commentary and local moderation remain heuristic.

## Walkthrough 3. What breaks first at 100,000 concurrent fans?

The first expected constraint is a single process holding all open sockets. File descriptors, resident memory and slow-client buffers grow with connections. Each delivery still needs a send per socket, so CPU, network egress and event-loop delay grow even when serialization happens once. A reconnect storm adds replay queries and queue memory. Prediction bursts, chat inserts and updates to the same match row then put pressure on the primary database and connection pool. This is a capacity analysis. The measured test used 55 local clients.

### Proposed scaling sequence

| Stage | Change | Correctness requirement |
| --- | --- | --- |
| 1. Separate ownership | Move simulation into a dedicated worker. Elect one leader per match with a lease and fencing token. Route admin commands and prediction locks through the same ordered owner. | Reject stale leaders at write time. Persist an outbox event with each committed delivery. |
| 2. Distribute sockets | Put WebSocket pods behind an L7 load balancer supporting upgrades, idle timeouts and draining. Publish committed events through Redis Pub/Sub by match. Share rate limits and provider budgets. | Subscribe before replay. Redis Pub/Sub is transient. Resume from PostgreSQL after disconnects, deduplicate by sequence and reconcile against the latest committed cursor. |
| 3. Protect storage | Use PgBouncer and bounded pools. Route historical reads to replicas, cache common score snapshots and leaderboard results, and keep writes on the primary. | Use the primary for replay unless the replica has reached the required commit. Preserve the unique prediction key. |
| 4. Decouple AI | Send commentary and recap jobs to Kafka or Redis Streams with worker groups, priority, deadlines and bounded retries. | Use ball sequence or match/cycle/innings as the idempotency key. Keep the initial fallback in the delivery transaction. |
| 5. Move fan-out closer | Cache hashed static assets on a CDN. Use regional edge push gateways for high-volume match rooms and cap per-socket buffers. | Disconnect slow consumers with resumable cursors. Keep authenticated responses out of shared caches. |

Validate each stage with staged load, reconnect bursts and leader failover. Track open descriptors, memory per socket, send-buffer depth, event-loop delay, p95/p99 delivery lag, replay time, database lock waits and replica lag before claiming capacity.

## Engineering trade-offs

| Decision | Benefit | Cost |
| --- | --- | --- |
| One long-running Express + `ws` process | The timer, connection state and replay handoff share a process. One public origin serves the UI, API and socket. | A restart disconnects fans. Stateless serverless handlers would need an external socket gateway, scheduler and shared state. |
| Hybrid AI with instant fallback | Fans see a line on every ball without waiting for model latency. Selective calls spend the budget on notable events. | Some lines stay deterministic. In-memory work can be lost at restart. Strict Ask clauses limit phrasing. |
| Supabase-compatible PostgreSQL with rolling retention | The database lifecycle can be independent of the Render web service. Indexed replay and SQL constraints work on local or hosted PostgreSQL. | Remote access adds latency and connection limits. Pruning shortens replay history. Render's **free** Postgres databases expire after 30 days, which makes them unsuitable for a longer unattended demo. [Render free service documentation](https://render.com/docs/free#free-render-postgres) |

The current remote pool uses TLS with `rejectUnauthorized: false`. Before handling sensitive production data, configure a trusted CA and enable certificate verification in [the pool configuration](src/server/db.ts).
