# OLISKEY Alpha source database structure audit — 2026-12-10

Read-only audit of Supabase project `neodvdmjhsviosuxhpkd`, PostgreSQL 17.11. This is a live-source baseline; take a final backup and refresh the counts immediately before cutover if the app continues receiving writes.

| Item | Source result |
|---|---:|
| Application tables in public/trading/intel | 70 |
| public tables | 23 |
| trading tables | 29 |
| intel tables | 18 |
| Rows in auth.users | 15 |
| Foreign keys across the 70 application tables | 70 |
| Application foreign keys referencing auth.users | 19 |
| RLS policies | 31 |
| Application tables with RLS enabled | 70 |
| Application functions | 24 (19 public, 5 trading) |
| Custom enum types | 13 |
| Application triggers | 16 |
| Storage buckets / objects | 0 / 0 |
| Supabase Vault secrets | 0 |

The exact live row count for every application table is in [source-row-counts-2026-12-10.csv](source-row-counts-2026-12-10.csv).

## Largest tables

- `public.quote_ticks`: 1,155,742 rows (about 147 MB).
- `intel.bars`: 377,285 rows (about 49 MB).
- Database size: about 214 MB.

## Restore boundaries

- Restore the 70 application tables, data, 13 enum types, 70 foreign keys, 31 RLS policies, 16 application triggers, and the application functions that remain relevant.
- Restore the 15 legacy `auth.users` rows into the app-owned compatibility table in Neon. Keep the original UUIDs because application ownership and foreign keys use them.
- Do not restore Supabase-managed auth internals, the `on_auth_user_created` trigger, the `public.handle_new_user()` trigger function, the Supabase `rls_auto_enable()` helper/event trigger, Storage, or Vault.
- The new backend-owned Neon signup provisioner replaces the old auth-user trigger. The old `auth.users` compatibility table is not Neon Managed Auth; the managed `neon_auth` schema remains separate and read-only to the application.
- Restore the source grants for `anon`, `authenticated`, and `service_role` using `database/neon/004_app_grants.sql` after the app schema is restored.

## Important corrections

The live-source catalog query returned **70 total application foreign keys, of which 19 reference auth.users**. Do not use the earlier rough estimate of 29 for either figure. The restore verification must check both totals separately.
