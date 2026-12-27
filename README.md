# Krikbuzz Live

Use Node.js 22.13+ and an existing PostgreSQL database. Tested on Node 24 and PostgreSQL 18.
The database user needs permission to create tables and indexes.

## PowerShell setup

```powershell
npm.cmd ci
if (!(Test-Path .env)) { Copy-Item .env.example .env }
```

Set DATABASE_URL in your local .env. Replace JWT_SECRET and both seed passwords
before first startup. The sample values are public. Existing accounts keep their
passwords and roles when the service restarts. Remote database connections use
TLS with certificate verification disabled as requested.

Run `npm.cmd run dev` and open http://localhost:4000. Vite runs inside Express
with hot reload disabled. Refresh the page after client edits. Production uses
`npm.cmd run build` followed by `npm.cmd start` from the project root.

## Checks

```powershell
npm.cmd test
npm.cmd run test:ws
Invoke-RestMethod http://localhost:4000/api/health
```

Tests use isolated in-memory PostgreSQL via PGlite and an ephemeral WebSocket
port. The health check requires the service to be running.

See AGENTS.md for HTTP and WebSocket contracts. Run a single service instance
so the automatic timer, admin requests and WebSocket rooms share one process.
The demo plays five overs per innings, pauses for six seconds after each match
and starts another cycle. SIM_INTERVAL_MS defaults to 3000. At each reset the
server keeps the latest DEMO_RETENTION_BALLS deliveries (default 4000).
The client follows the demo and reconnects using the latest scoreboard cursor.
LLM summaries, prediction scoring and chat posting are outside this milestone.
