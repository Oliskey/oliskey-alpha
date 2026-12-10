# OLISKEY Alpha backend — Oracle Cloud Always Free

## Decision

Use an Oracle Cloud Infrastructure (OCI) Ampere A1 Always Free VM as the first staging host instead of Render's paid persistent service. This is a real VM, not a one-month application-hosting trial. Oracle currently lists up to 2 OCPUs and 12 GB RAM for Always Free A1 compute, plus up to 200 GB of combined boot/block storage in the home region.

Always Free resources continue after the 30-day promotional credit ends, provided the VM and every attached resource remain inside the Always Free limits. Oracle usually requires a valid payment card for identity verification; it says the card is not charged unless the account is upgraded, although a temporary authorization hold may appear. If you do not want to provide a card, this host may not be available to you. Do not upgrade to Pay As You Go or create resources that are not labelled Always Free without reviewing the cost first.

Important limitations:
- A1 capacity may be unavailable in the selected home region.
- Oracle may reclaim an Always Free compute instance if it is considered idle. Its published idle test is a 7-day period in which CPU 95th-percentile use, network use, and (for A1) memory use are each below 20%. Oracle also says accounts left idle for 30 days or more may be treated as abandoned and become eligible for suspension or termination.
- Always Free does not include an uptime SLA or paid support. This is self-managed hosting. The owner is responsible for Linux updates, firewall rules, SSH security, Docker updates, backups, and monitoring.
- A free VM is not a promise of unlimited uptime or a substitute for backups.

## Why it fits this backend

OLISKEY Alpha is a long-running Node service. It serves the API and web app, holds WebSocket connections, runs price/settlement/order jobs and the Python Intel engine, and writes price history plus the AI Spot kill-switch state to disk.

The OCI A1 shape has enough RAM for a sensible initial staging test and supports ARM64. The current root Dockerfile uses official Node and Python images; LightGBM 4.7.0 publishes a Linux ARM64 wheel for Python 3.14. The full image still must be built and tested on the actual VM before any production cutover.

## Staging architecture

- Oracle Ubuntu 24.04 ARM64 VM, Always Free A1 shape.
- Docker Compose runs the existing root Dockerfile as one persistent Alpha service.
- Caddy provides HTTPS and forwards HTTP/WebSocket traffic to the Alpha container.
- Docker named volume `alpha-data` stores `/data/prices.bin` and `/data/spot-kill-switch.json`.
- Neon remains the database and authentication service.
- Staging hostname: `alpha-staging.oliskey.com`. Do not point the production hostname at this VM until validation and owner approval.

Configuration lives in `deploy/oracle/`:
- `docker-compose.yml` — Alpha service, health check, persistent data volume and Caddy.
- `Caddyfile` — HTTPS reverse proxy.
- `.env.example` — safe template only; real secrets stay on the VM.

## Create the Always Free VM

1. Create or sign in to an Oracle Cloud Free Tier account: https://www.oracle.com/cloud/free/
2. Choose the home region carefully. Always Free A1 compute must be created in the tenancy's home region. Because Neon is in AWS eu-west-2 (London), prefer Oracle UK South/London if it is offered as your home region and A1 capacity is available; otherwise choose the nearest available EU region. Do not choose a paid shape just to get capacity.
3. Create an Ubuntu 24.04 ARM64 VM using the VM.Standard.A1.Flex shape. Keep the total allocation at or below **2 OCPUs and 12 GB RAM**. The minimum boot volume is 47 GB. Oracle currently includes 200 GB total boot/block storage in the home region; keep the total across all volumes and backups inside the published Always Free limits. Confirm the console labels the compute and storage as **Always Free eligible** before creating it.
4. Assign a public IPv4 address and add your own SSH public key. Do not enable password-based SSH.
5. In the VM's Network Security Group or subnet security list, allow inbound TCP 22 from your trusted IP, and TCP 80/443 for the web service. Do not expose port 3311 publicly.
6. Add an A record for `alpha-staging.oliskey.com` pointing to the VM's public IPv4 address. Leave the existing production hostname unchanged.

If Oracle reports that the A1 shape is out of capacity, do not select a paid shape. Try another availability domain in the same home region or wait for capacity.

## Prepare Ubuntu

SSH into the VM, then run:

```bash
sudo apt-get update
sudo apt-get install -y docker.io docker-compose-v2 git
sudo systemctl enable --now docker
sudo usermod -aG docker "$USER"
```

Log out and SSH back in so the Docker group change takes effect. Then:

```bash
git clone --branch migration/neon-auth-staging https://github.com/Oliskey/oliskey-alpha.git
cd oliskey-alpha
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw --force enable
cd deploy/oracle
cp .env.example .env
chmod 600 .env
nano .env
```

Fill in the staging Neon pooled connection string and generate a new staging-only app JWT secret. Keep all real secrets in this file on the VM. Do not send them in chat or commit the file. For production later, copy the exact existing `TRADING_CREDENTIALS_KEYS` and `TRADING_CREDENTIALS_ACTIVE` values from the current host; changing them would prevent old encrypted exchange credentials from being decrypted.

Start the service:

```bash
docker compose up -d --build
docker compose ps
docker compose logs --tail=150 alpha
```

Check:

```bash
curl -fsS https://alpha-staging.oliskey.com/health
```

Caddy will request and renew the HTTPS certificate after DNS points to this VM and ports 80/443 are reachable.

## Required staging tests before production

- Database row counts for all 70 app tables match the source.
- All 70 application foreign keys (including the 19 that reference legacy auth.users) and orphan checks pass.
- All 31 RLS policies are restored and tested with real user identity claims.
- Financial ledger totals, account balances, trade history and user ownership match the source.
- All app functions and triggers are restored, except Supabase-only infrastructure triggers and the old auth-user trigger.
- Signup, email verification, login, password reset, Google reconnect, logout and admin TOTP work.
- WebSockets, price feed, order processing, paper trading, settlement, scheduled jobs and restart recovery work.
- Existing encrypted exchange credentials decrypt using the unchanged original key material.
- Kill-switch and price snapshot survive container restart and VM reboot.
- Paystack webhook signature checks and callback handling pass in staging.

Do not change the production DNS, production auth settings, Supabase source database, or Railway service until every test passes and the owner explicitly approves cutover. Keep Railway available for rollback during the observation period.

## References

- Oracle Always Free resources: https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm
- Oracle Free Tier FAQ and account verification: https://www.oracle.com/cloud/free/
- LightGBM 4.7.0 ARM64/Python 3.14 wheel: https://pypi.org/project/lightgbm/
