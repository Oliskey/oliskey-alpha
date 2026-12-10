# OLISKEY Alpha — Neon migration staging plan

## Safety boundary
- This work is staged on `migration/neon-auth-staging`.
- Production Supabase and the Neon default branch are not modified.
- The clean Neon branch is `alpha-migration-clean` (`br-still-band-bj0qw2ok`).
- Keep the source dump on the owner's phone and retain Supabase until cutover is explicitly validated.

## Source inventory (Supabase)
- PostgreSQL 17.11; 70 application tables across `public`, `trading`, and `intel`. Exact live-source row counts captured on 2026-12-10 are recorded in `database/neon/source-row-counts-2026-12-10.csv` for restore validation. The largest tables are `public.quote_ticks` (1,155,742 rows) and `intel.bars` (377,285 rows).
- 15 Supabase Auth users; 7 bcrypt password hashes and 8 users without a password hash.
- 31 RLS policies depend on `auth.uid()`.
- 19 of the 70 application foreign keys point to `auth.users`, including `profiles.id` and trading ownership/audit columns.
- `supabase_vault` is installed but unused by application functions; `vault.secrets` is empty, so the extension is excluded from the Neon restore.
- Storage buckets and objects both report zero.
- High-volume tables include `public.quote_ticks` (1,155,742 rows) and `intel.bars` (377,285 rows).

## Existing backend facts
- Express 5 / Node >=22.13 / PostgreSQL driver `pg`.
- `backend/src/routes/auth.js` currently uses Supabase Auth REST calls for signup, password login, Google OAuth, reset, and password changes.
- `backend/src/auth.js` issues the app's own HS256 JWTs using `SUPABASE_JWT_SECRET`; admin MFA is an app-owned TOTP flow in `public.admin_mfa`.
- Routes query `auth.users` directly, so migration must replace those joins and password lookups with an app-owned identity lookup against Neon Auth user IDs.
- The backend starts persistent trading, settlement, Intel and WebSocket workers. Preserve a long-running Node service for this workload; do not convert it blindly to short-lived request-only functions.

## Identity migration design
1. Do not copy Supabase's managed `auth` schema into Neon Auth.
2. Provision users through supported Neon Managed Better Auth APIs. Do not write directly to `neon_auth` managed tables.
3. Maintain a private mapping table from old Supabase UUID to new Neon Auth UUID during migration.
4. Rewrite every application FK that references `auth.users` using that mapping, then make `profiles.id` reference the new identity source (or a stable app-owned identity table if required by the final schema).
5. Keep user records, balances, trading records, ledger history, strategy records, ownership, and audit history attached to the same logical person.
6. Existing Supabase password hashes cannot be reused. Email/password users must set a new password. Google users reconnect using the same verified Google account; do not force them to create a password.
7. Preserve app-owned admin TOTP MFA. Neon Managed Auth's built-in MFA is not available; test the existing second-factor gate separately.
8. Reissue app session JWTs only after a valid Neon Auth session is verified server-side.

## Security requirements
- Rebuild all 31 RLS policies; never remove RLS as a shortcut.
- Recreate trusted identity context for `auth.uid()` policies or migrate policy predicates to a secure app-owned identity function.
- Audit every function, trigger, view, and extension dependency, especially Vault and `close_account`.
- Review SECURITY DEFINER functions and grants before exposing anything to clients.
- Ensure users cannot change their mapped identity or access another user's records.
- Preserve the admin promotion rule: admin status is never granted at public signup.

## Validation gates
- Compare exact row counts for every application table before/after import.
- Verify all foreign keys and orphan checks.
- Verify balances, transactions, trades, quote ticks, bars, notifications, user profiles, and trading ownership.
- Test signup, password reset, email/password login, Google reconnection, session refresh, logout, admin TOTP, account closure, and authorization boundaries.
- Test backend health, WebSocket streaming, order execution in paper/test mode, settlement, jobs, and restart recovery.
- Do not change production environment variables or point the live app at Neon until every gate passes.

## Remaining blockers
- The source function audit error was corrected by restricting the catalog query to ordinary functions before calling `pg_get_functiondef`.
- Google OAuth credentials must be entered directly into Neon securely, never pasted into chat.
- Production SMTP must be configured before relying on password-reset emails at scale.
- Final frontend auth entry points and deployment settings still need repo inspection.


## Additional staging inspection (2026-12-10)
- The clean branch has Neon Managed Auth, the app-owned identity compatibility objects, and supported extensions, but the 70 application tables and their data have not been imported yet. No user/trading records have been copied.
- Managed Auth currently has email/password enabled, signup allowed, email verification off, shared Neon email sender, and a Google provider placeholder with no client credentials. Trusted origins are empty; localhost is allowed. Do not add production origins to this test branch.
- The app uses a backend-issued OLISKEY app JWT after Neon Managed Auth verification. The email/password, email OTP verification, and password-reset screens now call the staged `app/src/lib/neonAuth.ts` client. Google OAuth is not yet complete; the old Google callback must not be treated as migrated.
- The current backend auth routes query `auth.users` for email/password metadata and use Supabase REST for signup, login, OAuth, password changes, and recovery. Those paths all need replacing; a database URL swap is not sufficient.
- The app uses UUID user IDs in its profile and trading ownership model, while Managed Better Auth's user IDs are provider-generated strings. Do not assume they can be forced to match. Preferred safe compatibility design to validate: keep the existing UUID as the stable app-person ID, add a private mapping from that UUID to the Neon Auth user ID, and issue the existing app JWT only after the backend verifies a real Neon Auth session and resolves that mapping. This avoids changing the owner UUID on every ledger/trade row. Never let a client supply either ID as proof of identity.
- The app has an AES-256-GCM exchange-credential vault in `backend/src/trading/vault.js`; the key material is held in backend environment secrets, not Supabase Vault. Keep the original encryption keys unchanged during migration and verify decrypt/re-encrypt tests before any hosting move.
- The long-running server also serves the exported app, runs price/settlement/trading/Intel jobs and WebSockets. Backend hosting must support a persistent Node process and WebSockets; a request-only/serverless deployment is unsuitable without a deliberate redesign.
- The clean Neon branch currently has no app tables, policies, or app functions. This is expected before the import; do not treat it as a completed migration.

## Revised implementation order
1. Complete the source-side function/trigger/view/extension audit, including any real Supabase Vault dependencies. The failed audit must be corrected by filtering `pg_proc.prokind = 'f'` before calling `pg_get_functiondef`.
2. Produce a restore plan that excludes Supabase-managed Auth objects, preserves app schemas and data, and handles the stable UUID-to-Neon-user mapping without writing into `neon_auth`.
3. Build and test a Neon Auth adapter plus frontend sign-in/recovery flow on this branch. Do not accept an email/password or Google identity until the Neon Auth session is verified server-side.
4. Restore into this clean branch, rebuild secure identity context and all RLS rules, then compare every table and validate constraints/functions/triggers.
5. Run the full backend and app test suite against staging. Keep production on Supabase until all gates pass.


## Complete backend dependency scan
The backend source scan found remaining Supabase Auth compatibility dependencies in:
- `backend/src/routes/auth.js`: signup, password login, Google callback, admin TOTP setup/check, change password, forgot/reset.
- `backend/src/routes/account.js`: profile/email join and change-password verification.
- `backend/src/routes/admin.js`: withdrawal email lookup.
- `backend/src/routes/aiTrading.js`: user email lookups for AI trading notices/actions.
- `backend/src/routes/payments.js`: email lookup during payment processing.
- `backend/src/auth.js`: app JWT signing secret is currently named `SUPABASE_JWT_SECRET`; it is an app signing secret, not a Neon Auth signing key. Keep a dedicated app JWT secret and rotate/configure it securely for the new host; do not use the Neon JWKS private material.
- `backend/src/supabaseAuth.js`: all Supabase REST Auth operations; replace with a Neon Managed Auth adapter and remove this module only after all call sites are migrated.
- `backend/src/trading/vault.js`: exchange credentials use app-managed AES-256-GCM keys from environment variables. This is not a dependency on Supabase Vault; retain the same key set for decryption.

## Compatibility decision to preserve app data IDs
The existing application uses UUID IDs as the person key across profiles, accounts, trades, transactions, and audit columns. To avoid rewriting every financial ownership key and risking orphaned history, the staging implementation should preserve those UUIDs as the stable OLISKEY app-person IDs. A private mapping links each stable app UUID to a Neon Auth user ID. The compatibility `auth.users` table is app-owned and mirrors the 35-column legacy source layout only so the old user rows and foreign keys can be restored; it is not the managed `neon_auth` schema. The backend must derive the mapping only from a server-verified Neon session. A client-supplied app UUID is never proof of identity.

The final SQL and adapter must be tested against Neon Auth's actual session-token format and documented verification flow before rollout. Do not deploy a guessed JWT verifier or accept the app's own JWT as proof of a Neon session.

## Work still blocked by source-side material / owner-only setup
- The full source database archive is on the owner's Android phone, not accessible through the connected Neon or GitHub tools. The actual data restore cannot happen until that phone-side archive is transferred to the clean staging branch.
- Google OAuth client ID and secret must be entered by the owner directly into Neon; they must not be sent in chat.
- Oracle Always Free A1 has been selected for staging. Deployment files and setup notes are committed, but the owner must create the OCI account/VM and staging DNS before the backend can be deployed.
- The read-only source audit has now been completed directly against Supabase. The 11 MB archive is still required for a full-fidelity restore.


## Neon clean-branch bootstrap executed and verified
- Applied `database/neon/001_identity_compat.sql` to `alpha-migration-clean` only.
- Created an app-owned compatibility `auth.users` table, private `app_private.neon_auth_identity` mapping table, and compatibility `auth.uid()`, `auth.jwt()`, and `auth.role()` functions.
- Created the compatibility Postgres roles `anon`, `authenticated`, and `service_role` where absent. No grants were opened on user identity tables.
- Verified that the clean branch still contains the managed `neon_auth` tables separately from the app-owned compatibility schema.
- Ran a temporary identity-map test using a fake test identity inside a SQL block; mapping and role claims passed, and the temporary rows were deleted in the same block.
- Verified that an anonymous request context returns NULL for `auth.uid()` and an empty JWT object. No application users or trading data have been inserted yet.
- The compatibility layer does not insert, update, or delete any managed `neon_auth` records.


## Neon auth adapter implementation (2026-12-10)
- Added `backend/src/neonAuth.js` on the migration branch.
- It verifies Neon Managed Auth access tokens using the configured JWKS, issuer, EdDSA algorithm, and required claims. It rejects non-authenticated roles and malformed email claims.
- It checks the subject against the read-only `neon_auth.user` record and requires `emailVerified = true`.
- On first verified sign-in, it links the Neon subject to the imported legacy OLISKEY UUID using exact email matching and a transaction. The client cannot provide the app UUID. Unique mapping conflicts fail closed.
- Added `POST /auth/neon/session`, which exchanges a verified Neon token for the existing OLISKEY app session and preserves the current admin TOTP step.
- Added a local-JWKS test for valid, malformed, wrong-role, and malformed-email tokens.
- This adapter intentionally does not provision brand-new app accounts yet. Signup must also create the profile, demo/NGN/USDT accounts, signup ledger transaction, and active user tasks; that will be implemented after the source schema and trigger audit are available.
- Frontend still uses the Supabase-era auth screens and Google callback. Do not set `AUTH_PROVIDER=neon` or point production at this adapter yet.
- Neon clean-branch verification after these commits: `auth.users = 0`, `app_private.neon_auth_identity = 0`, and `neon_auth.user = 0`. This confirms no legacy users or production data have been imported and no production cutover has occurred.
- GitHub Actions currently reports failed CI runs on the migration branch. The connected GitHub log endpoint did not return the job logs, so the cause is not yet established; do not mark this adapter test suite as passing until the run is diagnosed and rerun successfully.


## Live source database audit completed (2026-12-10)
The source Supabase project was queried read-only and is healthy (PostgreSQL 17.11). The earlier function audit error is resolved by filtering `pg_proc.prokind = 'f'` before calling `pg_get_functiondef`.

- **Application functions:** 19 in `public` (all SECURITY DEFINER) and 5 in `trading` (not SECURITY DEFINER). The 19 public functions are granted to `service_role` only, except the RLS event-trigger helper `public.rls_auto_enable()`, which has EXECUTE granted to all three API roles. Keep app RPC execution restricted to the backend/service role on Neon.
- **RLS:** 31 policies total: 18 in `public`, 13 in `trading`, none in `intel`. All 70 application tables inspected in `public`, `trading`, and `intel` have RLS enabled. The `intel` tables have no user policies and must remain backend-only; do not add broad client grants.
- **Views:** no application views or materialized views were found in the app schemas.
- **App triggers:** the `auth.users` insert trigger `on_auth_user_created` calls `public.handle_new_user()`. The trading schema has append-only triggers, deferred ledger-balance validation, admin-approval history, and live-trading safety guards. Preserve all of them.
- **Supabase infrastructure triggers:** storage and PostgREST/GraphQL/cron/net event triggers belong to Supabase infrastructure and should not be copied as application objects. The `ensure_rls` event trigger calls `public.rls_auto_enable()`; Neon should use explicit RLS enablement in reviewed migrations instead.
- **Vault:** `vault.secrets` contains zero rows. No application function references `vault.*`, `vault.secrets`, `vault.decrypted_secrets`, or `pgsodium`. The installed `supabase_vault` extension can be excluded from the Neon migration.
- **Extensions:** source has `pgcrypto`, `uuid-ossp`, and `pg_stat_statements` plus Supabase-only `supabase_vault` and core `plpgsql`. Keep only extensions required by app schema/functions and available on Neon; do not restore Supabase platform extensions.
- **Auth function dependencies:** only `public.close_account(uuid)` directly writes to `auth.users`; it must be rewritten so account closure never writes to Managed Better Auth tables. The user-creation trigger must be replaced with a backend-owned transaction that creates the app identity/profile/accounts/ledger/tasks after verified Neon signup.
- **Event trigger helper:** `public.rls_auto_enable()` is a SECURITY DEFINER event-trigger function with a `pg_catalog` search path. It is a Supabase schema-guard helper, not an app API. Do not copy it or the Supabase event trigger; explicitly enable RLS on every restored app table.
- **RLS compatibility:** the 31 policies rely on `auth.uid()`. The Neon branch's app-owned compatibility function must continue resolving a verified Neon subject through `app_private.neon_auth_identity`, while app-issued JWTs may continue using the stable app UUID subject. Recreate and test all 31 policies before exposing the database.

## Corrected source audit result
The earlier audit blocker is closed. Remaining database blocker is transferring the 11 MB custom-format dump from the owner's phone to the isolated Neon staging branch. Direct read-only Supabase inspection is now available and has been used for the function, trigger, RLS, view, extension, and Vault inventory; it does not replace the archive needed for a full-fidelity bulk restore.


## Signup provisioning added (2026-12-10)
- Added `database/neon/002_neon_signup_provision.sql`. After the application schema is restored, this creates an app-owned transaction function that checks the verified Neon user record (read-only), creates the stable OLISKEY UUID identity and mapping, and reproduces the old signup trigger's profile, DEMO/NGN/USDT accounts, demo ledger entry, and active tasks.
- The function is executable by `service_role` only; `PUBLIC`, `anon`, and `authenticated` cannot call it.
- The backend adapter now handles both cases: first verified login links an imported legacy user by verified email, while a new verified Neon user is provisioned through the SQL function. It never accepts an app UUID from the client.
- `POST /auth/neon/session` exchanges the Neon token for the existing OLISKEY app JWT and keeps the admin TOTP gate. New signups also preserve the invite-code and welcome-notification behavior.
- `GET /auth/config` now exposes the staging Neon Auth base URL when `AUTH_PROVIDER=neon`. The app frontend has not yet been switched; the old Supabase login and Google callback are still active until the native/web flow is implemented and tested.
- The SQL provisioning function cannot be applied or tested until the 70 application tables are restored. Do not set `AUTH_PROVIDER=neon` yet.


## Staging email verification setting
- Enabled email verification on `alpha-migration-clean` only.
- Sign-up verification emails are on, verification uses a 6-digit OTP, and users must verify before signing in.
- This is required because the backend only links an OLISKEY UUID after the matching Neon Auth account is verified. The current shared Neon email sender is for staging; production still needs a custom SMTP setup before cutover.
- Trusted origins remain empty until a real staging app URL is available. Google remains a placeholder until the owner enters OAuth credentials directly in Neon.


## Legacy auth table restore compatibility
- Queried the live source `auth.users` definition and confirmed its exact 35-column order, types, defaults and indexes.
- Rebuilt the empty staging `auth.users` compatibility table to match that structure. The table contains no users yet; no Supabase auth internals were copied into Neon.
- Added `database/neon/003_extensions.sql` and installed the supported `pgcrypto`, `uuid-ossp`, and `pg_stat_statements` extensions in the `extensions` schema on the clean Neon branch. Supabase Vault remains excluded because it is empty and unused.
- The row-count baseline for all 70 source app tables is saved in `database/neon/source-row-counts-2026-12-10.csv`. I re-queried all 70 tables on the live source after creating the baseline; all 70 counts still match exactly. Re-run counts against the final restored database before cutover because the live source may change later.

## Critical UUID identity-map correction
Neon Managed Auth user IDs are UUIDs, just like the legacy OLISKEY IDs. The first draft of `auth.uid()` checked for a UUID before checking the identity map, which would have returned the Neon UUID instead of the user's original OLISKEY UUID. This is now corrected in `001_identity_compat.sql` and applied to the clean staging branch: `auth.uid()` checks `app_private.neon_auth_identity` first, then falls back to a direct UUID subject for existing app-issued JWTs.
- Fixed a malformed `auth.uid()` definition in `database/neon/001_identity_compat.sql` (the earlier file had a broken regex string and duplicate trailing function fragment). Applied the corrected function on the clean Neon branch.
- Verified on the actual clean Neon branch after the auth table rebuild with a transaction using a fake Neon UUID and a different fake OLISKEY UUID.
- Confirmed Neon UUID subject resolves to the legacy OLISKEY UUID and app-issued UUID subject still resolves directly.
- Confirmed `auth.role()` returns `authenticated` from the claims. Test rows were deleted in the same transaction; no real users or production rows were touched.


## Expo frontend auth work
- Added `app/src/lib/neonAuth.ts`: calls Managed Auth over HTTPS, stores native session cookies/JWTs in Expo SecureStore, uses browser cookies on web, and supports email sign-up/sign-in, email OTP verification, sign-out, and OTP password reset. Neon docs confirm JWTs use EdDSA, 15-minute expiry, and issuer/audience equal to the auth URL origin.
- Updated `AuthContext` to exchange a verified Neon JWT for the stable OLISKEY app JWT. The app continues using its existing API/WebSocket token, so trading API authorization and admin TOTP remain app-controlled.
- Added an email verification screen and changed password reset to Neon Auth Email OTP endpoints. The actual API response/session token shape still needs live staging verification.
- The first-login instructions tell existing users to use the same email and choose a new password; verified email links them to their old OLISKEY UUID. Existing Supabase password hashes are not reused.
- **Not yet complete:** Google OAuth still needs the official Neon Auth client wrapper on web, and the app's end-to-end email/OTP/reset flows have not been tested against a deployed staging backend. Do not merge or cut over yet.
- The connected GitHub Actions runs on both `main` and the migration branch are currently failing; job logs were unavailable through the connected GitHub log action, so the cause is still unknown. Treat all new code as unverified until lint/typecheck/tests are run successfully.

## Backend hosting decision — Oracle Cloud Always Free
- The Neon project is in AWS `eu-west-2` (London). The app backend cannot be replaced by a request-only/serverless function because it runs persistent WebSockets, price, settlement, trading and Intel workers.
- User requested a backend that can remain free after any 30-day promotional trial. Oracle OCI Always Free A1 is the chosen staging target: up to 2 OCPUs and 12 GB RAM in the home region, within its free limits. Oracle may reclaim idle instances and A1 capacity may be unavailable; this is not a guaranteed uptime service.
- Added `deploy/oracle/docker-compose.yml`, `deploy/oracle/Caddyfile`, `deploy/oracle/.env.example`, and `docs/migrations/oracle-always-free-backend.md`. The Compose setup builds the existing root Dockerfile on ARM64, runs one persistent Alpha service, exposes it only to Caddy, supports WebSockets/HTTPS, and persists `/data` in a Docker volume.
- Staging hostname is `alpha-staging.oliskey.com`; production hostname, Railway and Vercel remain untouched. No OCI account or VM has been created from this chat.


## Email OTP and password-reset adjustment
- Password reset now uses Managed Better Auth's Email OTP endpoints (`/email-otp/request-password-reset` and `/email-otp/reset-password`) instead of reset links. This works with the staging shared Neon email sender and avoids requiring a custom SMTP provider just to test reset.
- Enabled `revoke_sessions_on_password_reset` and `send_verification_email_on_sign_in` on the clean staging branch.
- Neon documentation confirms Email OTP supports email verification and password reset using the shared Managed Auth email delivery; production still needs a dedicated SMTP provider. <https://neon.com/docs/auth/guides/plugins/email-otp>


## Persistent-host readiness changes
- Added a graceful shutdown path: save the price snapshot, close WebSocket clients, release the Postgres leader advisory lock, then close the HTTP server. A 25-second forced-exit guard prevents a stuck shutdown.
- Added `SPOT_KILL_SWITCH` so the kill-switch file can be placed on a persistent volume, and added a host commit marker to the health response.
- The backend stores price history and AI Spot kill-switch state under `/data`; the Oracle Docker Compose volume persists this data across container restarts and VM reboots. No VM has been provisioned yet.


## Backend hosting migration — Railway to Oracle Always Free (prepared, not deployed)
- Current live backend is still on Railway. No Railway service, domain, environment variable, or deployment has been changed or stopped.
- The repository already builds the full app and API in the root `Dockerfile`. It runs one long-lived Node process with Express, WebSockets at `/stream`, price engine, trade settlement, order execution, AI/Intel workers and scheduled reconciliation.
- The server also persists its price snapshot and AI Spot kill-switch state on disk. The existing Docker image sets `LOCALAPPDATA=/data`, so the replacement host must mount a persistent disk at exactly `/data`.
- Added the Oracle Always Free deployment layout under `deploy/oracle/`: ARM64 Docker build, one long-running Alpha service, Caddy HTTPS/WebSocket proxy, and a persistent `/data` volume. The setup guide limits the VM to 2 OCPUs, 12 GB RAM and Always Free storage.
- The paid Render blueprint has been removed. Oracle staging is not deployed yet; capacity, idle reclamation, account verification and owner-managed security remain explicit limitations.
- The Docker image already handles SIGTERM by saving the price snapshot, closing WebSockets and releasing the Postgres advisory leader lock. The server listens on the host-provided `PORT` and exposes `/health`.
- Added support for a dedicated `APP_JWT_SECRET`, retaining `SUPABASE_JWT_SECRET` as a temporary fallback so the current deployment is not broken by this code change.
- **Not yet done:** OCI account/VM setup, DNS for the staging subdomain, secret entry, Docker build, staging deployment, health/WebSocket/worker tests, production DNS switch, or Railway shutdown. Do not change production DNS until Neon data and auth validation pass.
- Before cutover, keep the existing trading credential encryption keys exactly unchanged. Never rotate `TRADING_CREDENTIALS_KEYS` during a host move; verify the existing encrypted exchange credentials decrypt on the new host first.

### Hosting cutover order
1. Restore and validate the database on the isolated Neon branch.
2. Finish Neon Auth frontend/backend integration and test the full suite.
3. Owner creates an OCI Always Free A1 VM and confirms every selected resource is labelled Always Free eligible.
4. Deploy staging from `deploy/oracle/`; enter secrets only in the VM's `.env` file, never in chat or Git.
5. Test `/health`, REST login, WebSockets, price feed, settlement, order reconciliation, AI workers, Paystack webhook signature, admin MFA, kill-switch persistence, price-snapshot persistence and encrypted exchange-key decryption.
6. Keep Railway running while staging is tested. Switch `alpha.oliskey.com` only after every test passes and the owner approves the cutover.
7. Observe the new host before removing the Railway service. Never delete Railway first.



## Phone-side database restore runner

- Added `scripts/restore-neon-staging.sh` for the existing verified 11 MB custom-format dump.
- The script checks the exact SHA256, insists on the clean staging Neon endpoint, verifies that the target has no app rows, filters the archive to the 70 OLISKEY tables plus the legacy `auth.users` data, and excludes Supabase-managed auth internals, Vault/Storage, event triggers, the old auth-user trigger, and ACLs.
- It restores the app schemas/data, applies the new signup provisioner and source-matching role grants, then checks all 70 tables, 70 foreign keys (19 to `auth.users`), 31 policies, 70 RLS-enabled tables, 16 triggers, 22 retained app functions, 13 enum types, 15 users, deleted-profile count, account balances, transaction totals and trade PnL.
- It also compares every table's row count with the 2026-12-10 source baseline. If any check differs, it stops and leaves production untouched. A partial restore must not be rerun on the same branch; create a fresh clean staging branch and inspect the failure first.
- The script has been added to CI for shell syntax checking. It has not yet been run against the phone archive.


## JWT identity isolation

- Neon Managed Auth tokens are resolved only through the private `neon_auth_user_id → app_user_id` map.
- A Neon UUID subject that has no mapping is rejected; it is never treated as an OLISKEY user UUID.
- App-issued OLISKEY session JWTs now carry issuer `oliskey-alpha` and audience `oliskey-alpha-api`. The Neon `auth.uid()` compatibility function accepts a direct UUID subject only when those app claims are present.
- A staging-only trusted origin, `https://alpha-staging.oliskey.com`, is configured on the clean Neon branch. No production auth origins or providers were changed.
- Tested the Neon-to-OLISKEY mapping, the app-issued UUID path, and rejection of an unmapped Neon UUID in a transaction on the clean staging branch. Temporary test rows were deleted in the same transaction.


## CI runner status — 2026-12-10

The latest CI run (`48464152293`) marks both `test` and `intel` as failed, but the GitHub Actions Jobs API reports `runner_id=0`, an empty runner name, and an empty steps array for both jobs. The jobs start and finish immediately and have no downloadable logs or artifacts. This means the workflow did not reach its first step; it is not evidence that the application tests themselves failed. The workflow now has the corrected working directories and restore-script syntax check, but it still needs a real runner execution before the tests can be marked passed.


## Restore-runner safety notes

- The restore runner imports the verified archive into the clean branch only. It never uses `--clean`, never drops existing objects, and rejects any endpoint other than the known staging endpoint.
- The identity bootstrap migration `001_identity_compat.sql` drops and recreates the compatibility table; it must never be rerun after data import. The restore runner deliberately does not execute it.
- The runner checks financial totals and stable/core table counts strictly. It reports live drift separately for the high-churn Intel, quote-tick, notification and signal tables; those are still imported from the archive, but a final sync is required before production cutover if their live counts changed after the phone backup.
