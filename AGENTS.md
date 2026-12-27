# Krikbuzz Live

Build one same-origin Node service. Keep Express, raw ws at /ws, and pg in src/server/.
Keep browser-safe types and Zod contracts in src/shared/. React, Vite and Tailwind
live in client/. Use relative API URLs. In production Express serves dist/client
and falls back to index.html for SPA navigation outside /api and /ws.
Never add Socket.IO, SQLite or a second deployment.

## HTTP contracts

- GET /api/health returns 200 {"status":"ok"} without accessing the database.
- POST /api/auth/signup takes {email,password,name}. Always assign fan, even if
  role is supplied. Hash with bcryptjs. Return 201 on success, 409 on duplicate.
- POST /api/auth/login takes {email,password}. Return 200 on success, 401 on
  invalid credentials.
- Both successes return exactly {token,user:{id,email,name,role}}. Roles are
  fan and admin. Never expose password hashes. Use Authorization: Bearer <token>.
  Verify JWT before requireRole('admin'). Missing or invalid credentials return
  401 and insufficient role returns 403.
- All HTTP errors use {"error":"..."}. Invalid request bodies return 400.
- GET /api/matches returns {matches:[{id,title,totalOvers,...score}]}.
  Score has runs, extras, wickets, overs, legalBalls, runRate, innings,
  currentOver (one-based), target, battingTeam, bowlingTeam, batterStats,
  bowlerStats, status, lastSeq and cycleNumber. Active innings also provide
  striker, nonStriker and currentBowler for the upcoming delivery. Older
  snapshots may omit these names. See src/shared/feed.ts.
- GET /api/matches/:id/balls returns {balls:[...]} in ascending seq order.
  Omitted since selects the latest 200. Explicit ?since=N selects the first
  1000 with seq > N. Every delivery has a numeric seq, type "ball", snake_case
  delivery fields and its own post-delivery score.
- POST /api/matches/:id/simulate requires admin. Accept optional count (1–12)
  and event (four, six, wicket, wide, noball, dot or single). Return {balls:[...]}.
  Stop on match completion. Return 409 during the six-second pause.

## Live feed

Keep /ws separate from SPA routes. /ws?matchId=demo&since=0 replays all
retained deliveries after the cursor in ascending order. Register replaying
sockets before awaiting SQL. Drain and deduplicate queued deliveries before
joining the live set. Ping every 25 seconds. Serialize live frames once.
chat, prediction_update, leaderboard_update, innings_summary, match_end and match_reset
are typed room notices without top-level seq. A commentary update references
an existing ball by seq. Only type "ball" advances the replay cursor.

Run one simulator process. Serialize timer and admin writes per match. Compute
scores from current innings rows with src/server/cricket.ts. WD and NB add
extras without advancing overs. Only WD is excluded from balls faced.
Save a historical score alongside each ball and derive lastSeq from its row.
After innings one, chase runs + 1. After innings two, broadcast match_end,
wait six seconds, reset, prune old demo deliveries and trim chat per match.
Never reset the BIGSERIAL sequence.

## Match insights under /api/matches/:id

- Save commentary and commentary_source "grounded-fallback" with the delivery.
  Broadcast the ball immediately after commit. Never await model work in the
  simulation queue. Upgrade verified lines of at most 180 characters with
  {type:"commentary",seq,commentary,source:"llm"}. Clients patch that ball.
- POST /ask is public and accepts {question} trimmed to 1–500 characters.
  Return {answer,grounded:true,source,factsUsed}. Sources are llm, sql-facts
  and refusal. Refusals include refused:true. Use one current-cycle SQL
  snapshot, verify numbers and keep player/stat associations intact.
- Store one summary per match, cycle and innings. GET /summaries returns
  {summaries} ordered by innings for the current cycle or explicit ?cycleNumber=N.
  Publish {type:"innings_summary",summary}. Each summary includes summaryText
  and exactly three distinct highlights. See src/shared/feed.ts.
- Share one provider budget across chat and all match insights. COMMENTARY_RPM
  additionally limits commentary attempts including failover. Never pass chat,
  account data or prior commentary into delivery or innings prompts.

## Fan features under /api/matches/:id

- POST /predictions requires Bearer auth and {innings,over,bucket}. Accept
  innings 1–2 and one-based overs through total_overs. Buckets in order are
  0-5, 6-10 and 11+. Return 201 {prediction}, 400 for invalid input or 409
  for closed or duplicate picks. Duplicate error is "Prediction already submitted for this over".
- Serialize picks with simulation and reset. The first legal ball locks an
  over. On the sixth legal ball, score total runs including extras atomically
  with the ball insert. Award 10 for exact, 3 for adjacent and 0 otherwise.
  Broadcast prediction_update and leaderboard_update with the current cycle.
- GET /predictions/me requires auth and returns {predictions} for this user
  and cycle. Public GET /leaderboard returns {leaderboard} for fans with
  scored picks in this cycle, by points DESC, exactHits DESC and name ASC.
  See src/shared/fans.ts for response fields.
- Public GET /chat returns {messages} with the latest 50 in chronological order.
  POST /chat requires auth and {text} trimmed to 1–300 characters. Return 201
  {message} and broadcast {type:"chat",message}. Never trust a client identity.
  Limit each user to five valid attempts per rolling ten seconds, then return
  429 with Retry-After. Blocked messages return 422 {error:"Message blocked by moderation",reason}.
- Always run local moderation before requesting model classification. Only send
  message text. Use src/server/llm.ts for native fetch, budget checks and one
  alternate provider. Chat has a combined 2500 ms deadline. Default to the
  local verdict if neither provider yields a validated decision.

## Persistence and checks

In client/, keep the last demo score, deliveries and cursor together in
localStorage. Reconnect with the saved cursor and deduplicate by ball seq.
Never advance it for commentary. Keep the JWT in sessionStorage, clear on
expiry or authenticated 401, and leave admin authorization to the server.
At widths below 960px use the sticky score and four tabs. Wider screens
keep the live feed alongside the fan panels.

Run idempotent PostgreSQL migrations and seeds before accepting application traffic.
Use parameterized SQL, DATABASE_URL and remote TLS. Preserve existing accounts
and demo match progress on restart. Scope balls, predictions and summaries by
match and cycle. Keep BIGSERIAL sequence values lossless.
Never commit .env or real secrets. Document configuration in .env.example.
Use npm run dev locally. Run npm test, npm run test:ws and npm run build before
handoff. npm start runs the compiled service. Update these contracts with changes.
