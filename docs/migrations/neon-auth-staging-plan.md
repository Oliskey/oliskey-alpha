# OLISKEY Alpha — Neon migration staging plan

## Safety boundary
- This work is staged on `migration/neon-auth-staging`.
- Production Supabase and the Neon default branch are not modified.
- The clean Neon branch is `alpha-migration-clean` (`br-still-band-bj0qw2ok`).
- Keep the source dump on the owner's phone and retain Supabase until cutover is explicitly validated.

## Source inventory (Supabase)
- PostgreSQL 17.11; 70 application tables across `public`, `trading`, and `intel`.
- 15 Supabase Auth users; 7 bcrypt password hashes and 8 users without a password hash.
- 31 RLS policies depend on `auth.uid()`.
- 29 foreign keys point to `auth.users`, including `profiles.id` and trading ownership/audit columns.
- `supabase_vault` extension is installed; function dependency audit is still required.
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
- The source function audit stopped at section 7 due a PostgreSQL catalog-query error; function, trigger, and view inventory must be rerun with a corrected query.
- Google OAuth credentials must be entered directly into Neon securely, never pasted into chat.
- Production SMTP must be configured before relying on password-reset emails at scale.
- Final frontend auth entry points and deployment settings still need repo inspection.
