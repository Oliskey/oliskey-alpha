# Oliskey Alpha

Trading app for Android, iOS and web, by Oliskeylee Ltd. Version 0.0.1.

- The demo account (α10,000) works: live prices for 17 crypto markets, simulated prices for the rest, each labelled.
- An AI trades on real prices with demo money, and each user chooses Always ask or Auto trade, from α100 per trade.
- Real money (Paystack deposits, withdrawals, auto trade) is built but switched off. See "Real-money gate" in CLAUDE.md.
- The web preview at https://oliskey-alpha.vercel.app shows the screens only. Sign-in and trading need the backend, which runs on port 3311 until it is hosted.

| Folder | What |
|---|---|
| `backend/` | Node 22+ Express API, WebSocket price stream, settlement, and it serves the web app |
| `app/` | Expo (SDK 58) app: Android, iOS and web |
| `supabase/migrations/` | Database schema and seed data |
| `supabase/local/` | Local-only stand-in for Supabase auth (never run on hosted Supabase) |
| `supabase/tests/` | Money-rule tests (roll back after running) |

## Run locally (one port: http://localhost:3311)

Needs Docker Desktop and Node 22.13+ (Expo SDK 58 requirement).

```
npm install          # first time only
npm run db:up        # start the local database (Docker container oliskey-alpha-app-db)
npm run db:reset     # WIPES local data, then applies all migrations
npm run build        # build the web app into app/dist (after changing app code)
npm start            # app + API + live prices, all on http://localhost:3311; restarts itself (scripts/run-server.mjs)
npm test             # end-to-end tests against the running server
npm run db:test      # check the money rules
```

Copy `backend/.env.example` to `backend/.env` before the first run. `SUPABASE_JWT_SECRET` must be a random
string of at least 32 characters. Make an admin with `npm run db:admin -- <email>`; admins must turn on 2-step login (Profile) before admin tools open.
On Render/Railway set `TRUST_PROXY=1`.
For live-reload while coding the app: `npm run app:dev` (Expo dev server; set `EXPO_PUBLIC_API_URL=http://localhost:3311` in app/.env).

Make yourself an admin (after registering in the app): `npm run db:admin -- you@example.com`

On a phone: install Expo Go, set `EXPO_PUBLIC_API_URL` / `EXPO_PUBLIC_WS_URL` in `app/.env` to your
computer's LAN IP (e.g. `http://192.168.1.20:3311`), add that origin to `ALLOWED_ORIGINS`, then `npm start -w app`
and scan the QR code.

## Deploy the Neon copy

This copy uses a separate Neon PostgreSQL database. The original production database and app remain untouched.

### Database (Neon)
1. Use Neon's pooled connection string as `DATABASE_URL` for the running backend.
2. Use Neon's direct, unpooled connection string as `DATABASE_URL_UNPOOLED` for migrations.
3. Run `node scripts/neon-migrate.mjs` from the repository root.
4. Confirm the script reports the `public` and `trading` schemas.

### Backend (Render)
The Express backend runs the live price engine, WebSocket stream, settlement jobs and Python market-intelligence engine. It needs a persistent Docker web service, not a serverless function.

1. Create a Render Web Service from branch `alpha-neon-v2`, using the repository's `render.yaml`.
2. Fill in the private environment variables listed in the Blueprint. Do not put database or Supabase service keys in the Expo app.
3. Keep the persistent disk mounted at `/data`; the backend stores its price snapshot and kill-switch state there.
4. Set `ALLOWED_ORIGINS` to the Vercel preview origin after the preview URL is created.

### Frontend (Vercel)
The existing Vercel project is already linked to this GitHub repository. A push to `alpha-neon-v2` creates a preview deployment; it does not change the `main` production deployment.

1. Set the Vercel Preview environment variable `HOSTED_API_URL` to the Render backend URL.
2. Deploy the `alpha-neon-v2` branch as a Vercel Preview.
3. Add the exact Vercel preview URL to the Render backend's `ALLOWED_ORIGINS`.
4. Test registration, login, demo wallet creation, assets, price feed, trades and WebSocket updates before considering any production switch.

### Authentication
Supabase Auth continues to manage passwords and Google sign-in. New and first-time Google users are mirrored into Neon so the Neon signup trigger creates their profile, demo wallet and tasks. Set `AUTH_PROVIDER=supabase`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and `SUPABASE_JWT_SECRET` on the backend only.

Real-money trading remains disabled by default. Do not enable it as part of this migration.
