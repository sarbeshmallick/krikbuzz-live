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

## Predictions and fan chat

Sign up or sign in to predict over totals and post messages. Picks lock on
the first legal ball. Completed overs earn 10, 3 or 0 points for exact,
adjacent or distant ranges. Rankings and personal picks reset each match
cycle. Chat history stays with the match across cycles.

Local moderation always runs. Set LLM_PROVIDER=none to keep all text local.
With keys configured, eligible messages go to Gemini and, on failure, Groq
by default. Only the message text is sent for classification. The total chat
deadline is 2.5 seconds. General JSON calls allow 3 seconds per provider.
Set GEMINI_RPM, GEMINI_TPM, GROQ_RPM and GROQ_TPM to fit your account.
Each provider defaults to 5 requests and 6000 estimated tokens per rolling
minute. A zero limit disables requests to that provider. These counters are
process-local and do not account for other services or daily quotas.

## Match insights

Every ball carries instant commentary. A bounded worker can upgrade wickets,
boundaries and over endings. COMMENTARY_RPM defaults to six attempts per
minute across providers. Set it to zero to disable only commentary upgrades.

Ask the match accepts questions such as “Who is the top scorer?”, “How many
runs in the last over?” and “What is the chase equation?”. With providers
enabled, the service can send the question and match facts for synthesis.
Answers use verified statements from the current cycle. Unsupported questions
receive a refusal. With LLM_PROVIDER=none, commentary, Ask and innings recaps
continue using stored facts. Previous recaps remain available through
`GET /api/matches/demo/summaries?cycleNumber=1` with the desired cycle number.
