# OLISKEY Alpha: Neon + Cloud Run Migration

Status: preparation only. Production has not been changed.

## Target architecture
- Keep the Expo web/mobile clients and their current URLs.
- Run the existing Docker application (Node.js API, Python intelligence engine, WebSocket server, trading scheduler/leader) on an always-on Cloud Run service initially. Do not split processes during the first cutover.
- Use the dedicated Neon PostgreSQL project `oliskey-alpha-production` (PostgreSQL 17, London region) as the target database.
- Move persistent `/data` price-history files to durable object storage and verify model files are included or separately stored.
- Keep Vercel frontend hosting unchanged unless later testing proves a reason to move it.

## Confirmed repository facts
- Root workspaces are `backend` and `app`; Node runtime is >=22.13.
- `Dockerfile` builds Expo web output, then creates a Python 3.14 image containing Node, the Express backend, Python intelligence engine and seeded models.
- `backend/src/server.js` runs API routes, WebSockets, order handling, settlement, trading jobs, strategy runner and intelligence integration.
- `backend/src/intel.js` starts Python as a child process on localhost.
- `backend/src/leader.js` uses a PostgreSQL session advisory lock to ensure only one instance runs settlement/trading jobs.
- `backend/src/db.js` currently uses a pg Pool; `leader.js` opens a separate pg.Client connection.
- `backend/src/stream.js` uses WebSockets.
- `scripts/run-server.mjs` restarts the backend process; container orchestration must still restart the whole service on failure.
- The current `Dockerfile` uses a persistent `/data` path for price history.
- Current repo deployment notes say the backend needs an always-on server, not a conventional short-lived serverless function.

## Neon preparation
- Target project: `little-haze-72127560`
- Target database: `oliskey_alpha`
- Target region: `aws-eu-west-2`
- Test branch: `alpha-migration-test` (isolated from production main branch)
- The test branch is currently empty, as is the target main database.
- Use a pooled connection string for ordinary API traffic and a direct connection string for the session advisory-lock leader. Do not put credentials in source control.

## Critical blockers before schema/data migration
1. The connected Supabase account currently exposes only `oliskey-fleet` and `School-app-`; no Alpha source database was found. The Alpha source database/project must be identified and access granted before data export.
2. The repository documents Supabase Auth compatibility and contains Supabase-specific migrations and local auth stand-ins. Before moving away from Supabase, map and test account identity, password hashes/reset, JWT signing, MFA, triggers, grants, RLS policies and SQL functions. Do not assume changing `DATABASE_URL` is enough.
3. Confirm the exact source schema/migration set and the production database row counts before importing anything.
4. Preserve user IDs and all financial/trading records. Verify balance totals and open trades before and after import.
5. Cloud Run instances can restart and scale. Initially configure a single instance for the combined service and validate advisory-lock failover before considering more instances. WebSocket clients must reconnect after instance restarts/timeouts.
6. Persist price snapshots and other mutable files outside the container filesystem.

## Required validation before cutover
- Schema and migration checks; row counts and financial aggregate comparisons.
- Registration, login, password reset, session expiry, MFA and account deletion.
- Wallets, deposits/withdrawals in test mode, payment webhook idempotency.
- Trade open/close/settlement, pending orders, risk limits, kill switch and duplicate-execution prevention.
- Strategy runner, Python engine health/restart, market data, WebSocket reconnects and push notifications.
- Restart/redeploy recovery, persistent price history, backup and restore drill.
- Demo/paper trading soak test with real-money functions disabled.

## Cutover and rollback
- Keep current Railway service and source database unchanged during migration and testing.
- Take a fresh source backup immediately before any cutover.
- Run a final delta sync while writes are paused or use a verified replication plan.
- Switch production only after all critical checks pass and explicit owner approval.
- Keep the old service and backup available for rollback. Never dual-run trade execution against the same production accounts.
- Do not delete Railway or the old database until the new service has been stable and the owner explicitly approves retirement.

## Current execution state
Preparation branches have been created in GitHub and Neon. No production traffic, credentials, source database records, or production configuration have been changed.
