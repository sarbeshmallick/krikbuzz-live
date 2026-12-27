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
  bowlerStats, status, lastSeq and cycleNumber. See src/shared/feed.ts.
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
chat, commentary, prediction_update, innings_summary, match_end and match_reset
are typed room notices without top-level seq. Only balls advance the cursor.

Run one simulator process. Serialize timer and admin writes per match. Compute
scores from current innings rows with src/server/cricket.ts. WD and NB add
extras without advancing overs. Only WD is excluded from balls faced.
Save a historical score alongside each ball and derive lastSeq from its row.
After innings one, chase runs + 1. After innings two, broadcast match_end,
wait six seconds, reset, prune old demo deliveries and trim chat per match.
Never reset the BIGSERIAL sequence.

## Persistence and checks

Run idempotent PostgreSQL migrations and seeds before accepting application traffic.
Use parameterized SQL, DATABASE_URL and remote TLS. Preserve existing accounts
and demo match progress on restart. Scope balls, predictions and summaries by
match and cycle. Keep BIGSERIAL sequence values lossless.
Never commit .env or real secrets. Document configuration in .env.example.
Use npm run dev locally. Run npm test, npm run test:ws and npm run build before
handoff. npm start runs the compiled service. Update these contracts with changes.
