# Oliskey Alpha on Neon

This branch keeps the Expo frontend and the existing Express backend, while moving application data to a separate Neon PostgreSQL project.

## Database setup

1. Set `DATABASE_URL` to Neon's pooled connection string for the running backend.
2. Set `DATABASE_URL_UNPOOLED` to the direct (non-pooled) connection string for schema migrations.
3. Run `node scripts/neon-migrate.mjs` from the repository root.
4. Confirm the migration script reports the `public` and `trading` schemas.

The bootstrap creates the small `auth.users` mirror and `auth.uid()` function required by the existing schema. Supabase Auth remains responsible for passwords and Google sign-in. New Supabase identities are mirrored into Neon so the profile, demo wallet and task signup trigger runs in the Neon database.

The migration script records each applied SQL file in `public.neon_schema_migrations`; it will not silently replay an already applied migration.

## Vercel and the backend

Vercel serves the Expo web build. The Express backend also runs long-lived price, WebSocket, settlement and market-intelligence workers, so it must run on a persistent Node host. Set Vercel's `HOSTED_API_URL` to that backend's HTTPS base URL. The build script then embeds the matching REST and WebSocket URLs in the web app.

Do not put database credentials or Supabase service-role keys in Expo public variables. They belong only in the backend host's private environment.
