#!/usr/bin/env bash
# Restore the OLISKEY Alpha custom-format backup into the isolated Neon staging branch.
# Never run this against the Neon default/production branch.
set -Eeuo pipefail

DUMP="${1:-$HOME/oliskey_alpha_backup.dump}"
EXPECTED_SHA="248502f6bebc185fe633a3e19763c9e9e32964d1b9a847f8a0884283b0bf32cd"
STAGING_ENDPOINT="ep-cool-frog-bj38edhb"
BRANCH="migration/neon-auth-staging"
RAW="https://raw.githubusercontent.com/Oliskey/oliskey-alpha/$BRANCH"
WORK="$HOME/alpha-neon-restore"
mkdir -p "$WORK"

if ! command -v curl >/dev/null 2>&1 && command -v pkg >/dev/null 2>&1; then pkg install curl -y; fi
for cmd in pg_restore psql sha256sum curl awk grep du tee; do
  command -v "$cmd" >/dev/null 2>&1 || { echo "Missing command: $cmd"; exit 1; }
done

[[ -f "$DUMP" ]] || { echo "Backup not found: $DUMP"; exit 1; }
ACTUAL_SHA="$(sha256sum "$DUMP" | awk '{print $1}')"
[[ "$ACTUAL_SHA" == "$EXPECTED_SHA" ]] || {
  echo "Backup SHA256 does not match the verified phone backup."
  echo "Expected: $EXPECTED_SHA"
  echo "Found:    $ACTUAL_SHA"
  echo "Stop here. Do not restore a different or damaged archive."
  exit 1
}

echo "Backup verified: $(du -h "$DUMP" | awk '{print $1}')"
echo "Enter the Neon connection string for the clean STAGING branch."
echo "Use the direct connection if available. The password will not be shown."
if [[ -z "${NEON_DATABASE_URL:-}" ]]; then
  read -r -s -p "Neon staging connection string: " NEON_DATABASE_URL
  echo
fi
export NEON_DATABASE_URL
trap 'unset NEON_DATABASE_URL' EXIT

# Parse and display only the hostname; never print credentials or the full URL.
DB_HOST="$(printf '%s' "$NEON_DATABASE_URL" | sed -E 's#^[^@]*@([^:/?]+).*#\\1#')"
if [[ "$DB_HOST" != *"$STAGING_ENDPOINT"* ]]; then
  echo "Wrong Neon endpoint."
  echo "Detected server hostname: $DB_HOST"
  echo "Expected hostname to contain: $STAGING_ENDPOINT"
  echo "No database changes were made."
  exit 1
fi
case "$NEON_DATABASE_URL" in
  *"sslmode=require"*) ;;
  *) echo "Connection string must include sslmode=require."; exit 1 ;;
esac
case "$NEON_DATABASE_URL" in
  *@*-pooler.*)
    echo "This is a pooled Neon URL. pg_restore must use the DIRECT (non-pooler) connection string."
    echo "In Neon Console, open the clean staging branch, choose Connect, select Direct connection, and use that URL here."
    exit 1
    ;;
esac

DB_NAME="$(psql -X -v ON_ERROR_STOP=1 -Atq "$NEON_DATABASE_URL" -c 'select current_database()')"
[[ "$DB_NAME" == "oliskey_alpha" ]] || { echo "Wrong database: $DB_NAME"; exit 1; }

PREFLIGHT="$(psql -X -v ON_ERROR_STOP=1 -At -F '|' "$NEON_DATABASE_URL" -c "
select
 (select count(*) from information_schema.tables where table_schema in ('public','trading','intel') and table_type='BASE TABLE'),
 (select count(*) from auth.users),
 (select count(*) from app_private.neon_auth_identity),
 (select count(*) from information_schema.columns where table_schema='auth' and table_name='users'),
 (select count(*) from pg_extension where extname in ('pgcrypto','uuid-ossp','pg_stat_statements'));
")"
IFS='|' read -r APP_TABLES LEGACY_USERS IDENTITY_LINKS AUTH_COLUMNS EXTENSIONS <<< "$PREFLIGHT"
if [[ "$APP_TABLES" != "0" || "$LEGACY_USERS" != "0" || "$IDENTITY_LINKS" != "0" || "$AUTH_COLUMNS" != "35" || "$EXTENSIONS" != "3" ]]; then
  echo "The staging database is not in the expected empty, prepared state."
  echo "App tables=$APP_TABLES, legacy users=$LEGACY_USERS, identity links=$IDENTITY_LINKS, auth columns=$AUTH_COLUMNS, extensions=$EXTENSIONS"
  echo "Do not continue or rerun on a partially restored branch."
  exit 1
fi

echo "Staging target verified. Reading archive contents..."
pg_restore --list "$DUMP" > "$WORK/source-full.toc"

# Keep only the OLISKEY application schemas and the legacy auth.users DATA.
# The auth.users table itself already exists as an app-owned compatibility table.
# Supabase-managed auth tables, the old signup trigger, Vault/Storage, event triggers,
# ACLs, and Supabase infrastructure are deliberately excluded.
awk '
  /^;/ { print; next }
  / TABLE DATA auth users / { print; next }
  {
    if ($0 ~ / (TABLE|TABLE DATA|SEQUENCE|SEQUENCE SET|SEQUENCE OWNED BY|FUNCTION|PROCEDURE|TYPE|DOMAIN|AGGREGATE|OPERATOR|OPERATOR CLASS|OPERATOR FAMILY|COLLATION|CONVERSION|CAST|TRANSFORM|MATERIALIZED VIEW|MATERIALIZED VIEW DATA|VIEW|INDEX|INDEX ATTACH|CONSTRAINT|FK CONSTRAINT|TRIGGER|POLICY|ROW SECURITY|DEFAULT|STATISTICS|RULE|TABLE ATTACH) (public|trading|intel) /) {
      if ($0 ~ / FUNCTION public handle_new_user/) next
      if ($0 ~ / FUNCTION public rls_auto_enable/) next
      print
    }
  }
' "$WORK/source-full.toc" > "$WORK/restore.toc"

TABLE_DEFS="$(grep -Ec ' TABLE (public|trading|intel) ' "$WORK/restore.toc" || true)"
TABLE_DATA="$(grep -Ec ' TABLE DATA (public|trading|intel) ' "$WORK/restore.toc" || true)"
AUTH_USER_DATA="$(grep -Ec ' TABLE DATA auth users ' "$WORK/restore.toc" || true)"
POLICIES="$(grep -Ec ' POLICY (public|trading|intel) ' "$WORK/restore.toc" || true)"
TRIGGERS="$(grep -Ec ' TRIGGER (public|trading|intel) ' "$WORK/restore.toc" || true)"
FUNCTIONS="$(grep -Ec ' FUNCTION (public|trading|intel) ' "$WORK/restore.toc" || true)"
FK_ENTRIES="$(grep -Ec ' FK CONSTRAINT (public|trading|intel) ' "$WORK/restore.toc" || true)"

echo "Archive preflight: tables=$TABLE_DEFS data=$TABLE_DATA auth.users-data=$AUTH_USER_DATA policies=$POLICIES triggers=$TRIGGERS functions=$FUNCTIONS foreign-keys=$FK_ENTRIES"
if [[ "$TABLE_DEFS" != "70" || "$TABLE_DATA" != "70" || "$AUTH_USER_DATA" != "1" || "$POLICIES" != "31" || "$TRIGGERS" != "16" || "$FUNCTIONS" != "22" || "$FK_ENTRIES" != "70" ]]; then
  echo "Archive contents do not match the audited OLISKEY source structure."
  echo "Nothing has been restored. Send the output above before proceeding."
  exit 1
fi

echo "Downloading the reviewed post-restore SQL..."
curl -fsSL "$RAW/database/neon/002_neon_signup_provision.sql" -o "$WORK/002_neon_signup_provision.sql"
curl -fsSL "$RAW/database/neon/004_app_grants.sql" -o "$WORK/004_app_grants.sql"
curl -fsSL "$RAW/database/neon/source-row-counts-2026-12-10.csv" -o "$WORK/source-row-counts.csv"

# These schemas do not exist in the empty Neon branch; public/auth/extensions already do.
psql -X -v ON_ERROR_STOP=1 "$NEON_DATABASE_URL" -c 'CREATE SCHEMA IF NOT EXISTS trading; CREATE SCHEMA IF NOT EXISTS intel;'

echo "Starting restore. Keep Termux open and do not interrupt this process..."
export PGOPTIONS='-c search_path=public,extensions,trading,intel,auth'
pg_restore --no-owner --no-acl --exit-on-error --single-transaction --use-list="$WORK/restore.toc" \
  --dbname="$NEON_DATABASE_URL" "$DUMP" 2>&1 | tee "$WORK/restore.log"
unset PGOPTIONS

echo "Installing the verified-signup provisioner and source-matching role grants..."
psql -X -v ON_ERROR_STOP=1 "$NEON_DATABASE_URL" -f "$WORK/002_neon_signup_provision.sql"
psql -X -v ON_ERROR_STOP=1 "$NEON_DATABASE_URL" -f "$WORK/004_app_grants.sql"

echo "Checking database structure and ownership..."
STRUCTURE="$(psql -X -v ON_ERROR_STOP=1 -At -F '|' "$NEON_DATABASE_URL" -c "
select
 (select count(*) from information_schema.tables where table_schema in ('public','trading','intel') and table_type='BASE TABLE'),
 (select count(*) from pg_constraint c join pg_class t on t.oid=c.conrelid join pg_namespace n on n.oid=t.relnamespace where c.contype='f' and n.nspname in ('public','trading','intel')),
 (select count(*) from pg_constraint c join pg_class t on t.oid=c.conrelid join pg_namespace n on n.oid=t.relnamespace where c.contype='f' and n.nspname in ('public','trading','intel') and c.confrelid='auth.users'::regclass),
 (select count(*) from pg_policies where schemaname in ('public','trading','intel')),
 (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','trading','intel') and c.relkind='r' and c.relrowsecurity),
 (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','trading','intel') and p.prokind='f'),
 (select count(*) from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where not t.tgisinternal and n.nspname in ('public','trading','intel')),
 (select count(*) from pg_type t join pg_namespace n on n.oid=t.typnamespace where n.nspname in ('public','trading','intel') and t.typtype='e'),
 (select count(*) from auth.users),
 (select count(*) from public.profiles),
 (select count(*) from public.profiles where deleted_at is not null),
 (select count(*) from public.profiles where is_admin),
 (select count(*) from public.profiles where active_account_id is not null);
")"
IFS='|' read -r APP_TABLES FK_TOTAL FK_AUTH POLICY_COUNT RLS_TABLES FUNCTION_COUNT TRIGGER_COUNT ENUM_COUNT USER_COUNT PROFILE_COUNT DELETED_COUNT ADMIN_COUNT ACTIVE_ACCOUNT_SET <<< "$STRUCTURE"
echo "Tables=$APP_TABLES FKs=$FK_TOTAL (auth.users=$FK_AUTH) policies=$POLICY_COUNT RLS tables=$RLS_TABLES functions=$FUNCTION_COUNT triggers=$TRIGGER_COUNT enums=$ENUM_COUNT users=$USER_COUNT profiles=$PROFILE_COUNT deleted_profiles=$DELETED_COUNT admins=$ADMIN_COUNT active_accounts=$ACTIVE_ACCOUNT_SET"
if [[ "$APP_TABLES" != "70" || "$FK_TOTAL" != "70" || "$FK_AUTH" != "19" || "$POLICY_COUNT" != "31" || "$RLS_TABLES" != "70" || "$FUNCTION_COUNT" != "22" || "$TRIGGER_COUNT" != "16" || "$ENUM_COUNT" != "13" || "$USER_COUNT" != "15" || "$PROFILE_COUNT" != "15" || "$DELETED_COUNT" != "6" || "$ADMIN_COUNT" != "0" || "$ACTIVE_ACCOUNT_SET" != "15" ]]; then
  echo "STRUCTURE CHECK FAILED. Do not switch production or rerun this script."
  exit 2
fi

echo "Checking financial balances and history against the source snapshot..."
ACCOUNT_TOTALS="$(psql -X -v ON_ERROR_STOP=1 -At -F '|' "$NEON_DATABASE_URL" -c "
select type,currency,count(*),sum(balance)::numeric(20,2),sum(locked)::numeric(20,2),sum(bonus_locked)::numeric(20,2)
from public.accounts group by type,currency order by type,currency;
")"
EXPECTED_ACCOUNT_TOTALS="$(cat <<'EOF'
DEMO|ALPHA|15|141360.42|0.00|0.00
NGN|NGN|15|0.00|0.00|0.00
USDT|USDT|15|0.00|0.00|0.00
EOF
)"
if [[ "$ACCOUNT_TOTALS" != "$EXPECTED_ACCOUNT_TOTALS" ]]; then
  echo "ACCOUNT BALANCE CHECK FAILED. Expected:"
  printf '%s\n' "$EXPECTED_ACCOUNT_TOTALS"
  echo "Actual:"
  printf '%s\n' "$ACCOUNT_TOTALS"
  exit 2
fi

TRANSACTION_TOTALS="$(psql -X -v ON_ERROR_STOP=1 -At -F '|' "$NEON_DATABASE_URL" -c "
select type,status,count(*),sum(amount)::numeric(20,2)
from public.transactions group by type,status order by type,status;
")"
EXPECTED_TRANSACTION_TOTALS="$(cat <<'EOF'
stake|completed|522|-114461.67
payout|completed|335|162082.09
refund|completed|7|3510.00
task_reward|completed|2|30.00
demo_reset|completed|22|90200.00
EOF
)"
if [[ "$TRANSACTION_TOTALS" != "$EXPECTED_TRANSACTION_TOTALS" ]]; then
  echo "TRANSACTION HISTORY CHECK FAILED. Expected:"
  printf '%s\n' "$EXPECTED_TRANSACTION_TOTALS"
  echo "Actual:"
  printf '%s\n' "$TRANSACTION_TOTALS"
  exit 2
fi

TRADE_TOTALS="$(psql -X -v ON_ERROR_STOP=1 -At -F '|' "$NEON_DATABASE_URL" -c "
select status,result,count(*),sum(amount)::numeric(20,2),sum(coalesce(pnl,0))::numeric(20,2)
from public.trades group by status,result order by status,result;
")"
EXPECTED_TRADE_TOTALS="$(cat <<'EOF'
closed|win|334|80426.78|81529.42
closed|loss|181|30524.89|-30399.00
closed|refund|7|3510.00|0.00
EOF
)"
if [[ "$TRADE_TOTALS" != "$EXPECTED_TRADE_TOTALS" ]]; then
  echo "TRADE/PnL CHECK FAILED. Expected:"
  printf '%s\n' "$EXPECTED_TRADE_TOTALS"
  echo "Actual:"
  printf '%s\n' "$TRADE_TOTALS"
  exit 2
fi

SAFETY_TOTALS="$(psql -X -v ON_ERROR_STOP=1 -At -F '|' "$NEON_DATABASE_URL" -c "
select
 (select count(*) from public.admin_mfa),
 (select count(*) from trading.exchange_connections),
 (select count(*) from trading.account_ledger),
 (select count(*) from trading.positions),
 (select count(*) from trading.trading_orders);
")"
if [[ "$SAFETY_TOTALS" != "0|0|0|0|0" ]]; then
  echo "Unexpected admin MFA, exchange key, ledger, position or order rows: $SAFETY_TOTALS"
  exit 2
fi

echo "Comparing all 70 table row counts with the live-source baseline..."
SQL=""
SEP=""
while IFS=, read -r TABLE EXPECTED; do
  [[ "$TABLE" == "table_name" ]] && continue
  [[ "$TABLE" =~ ^(public|trading|intel)\.[a-z_][a-z0-9_]*$ ]] || { echo "Bad table name in baseline: $TABLE"; exit 1; }
  SQL+="$SEP SELECT '$TABLE' AS table_name, count(*)::bigint AS row_count FROM $TABLE"
  SEP=" UNION ALL "
done < "$WORK/source-row-counts.csv"
psql -X -v ON_ERROR_STOP=1 -Atq -F, "$NEON_DATABASE_URL" -c "$SQL" > "$HOME/oliskey_alpha_neon_row_counts.csv"
set +e
awk -F, '
  NR==FNR { if (FNR>1) expected[$1]=$2; next }
  {
    if (expected[$1] != $2) {
      if ($1 ~ /^intel\./ || $1 == "public.quote_ticks" || $1 == "public.notifications" || $1 == "public.signal_alerts" || $1 == "trading.system_events" || $1 == "trading.security_audit_logs") {
        printf "LIVE_DATA_DRIFT %s baseline=%s restored=%s\n", $1, expected[$1], $2
        dynamic=1
      } else {
        printf "CORE_COUNT_DIFFERENCE %s baseline=%s restored=%s\n", $1, expected[$1], $2
        core=1
      }
    }
  }
  END { if (core) exit 2; if (dynamic) exit 3 }
' "$WORK/source-row-counts.csv" "$HOME/oliskey_alpha_neon_row_counts.csv"
COUNT_STATUS=$?
set -e

if [[ "$COUNT_STATUS" == "2" ]]; then
  echo "CORE TABLE COUNTS DIFFER. Do not cut over. The restored database is staging only."
  echo "Actual counts saved to: $HOME/oliskey_alpha_neon_row_counts.csv"
  echo "Restore log saved to: $WORK/restore.log"
  exit 2
fi
if [[ "$COUNT_STATUS" == "3" ]]; then
  echo "STAGING RESTORE COMPLETE, but live market/Intel/notification tables changed since the phone backup."
  echo "The restored data is preserved. A final sync of those changing tables is required before cutover."
else
  echo "All 70 source table row counts match the live baseline."
fi

echo "STRUCTURE AND FINANCIAL CHECKS PASSED: 70 app tables, 15 legacy users, 70 foreign keys, 31 RLS policies, 16 triggers, 22 required functions and 13 enums."
echo "Actual row counts: $HOME/oliskey_alpha_neon_row_counts.csv"
echo "Restore log: $WORK/restore.log"
echo "This is still STAGING only. Do not change production or stop Railway."
