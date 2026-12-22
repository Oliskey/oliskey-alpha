import pg from 'pg';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const migrationsDir = path.join(root, 'supabase', 'migrations');
const connectionString = process.env.DATABASE_URL_UNPOOLED || process.env.NEON_DATABASE_URL;

if (!connectionString) {
  throw new Error('Set DATABASE_URL_UNPOOLED to the direct Neon connection string before running migrations.');
}
const host = new URL(connectionString).hostname;
if (host.includes('-pooler')) {
  throw new Error('Migrations require Neon's direct (unpooled) connection string.');
}

const client = new pg.Client({ connectionString, application_name: 'oliskey-alpha-neon-migrate' });

async function apply(version, sql) {
  const existing = await client.query(
    'SELECT 1 FROM public.neon_schema_migrations WHERE version = $1',
    [version],
  );
  if (existing.rowCount) {
    console.log('skip', version);
    return;
  }

  await client.query('BEGIN');
  try {
    await client.query(sql);
    await client.query(
      'INSERT INTO public.neon_schema_migrations (version) VALUES ($1)',
      [version],
    );
    await client.query('COMMIT');
    console.log('applied', version);
  } catch (error) {
    await client.query('ROLLBACK');
    throw new Error(`Migration ${version} failed: ${error.message}`, { cause: error });
  }
}

await client.connect();
try {
  const bootstrap = await readFile(path.join(root, 'database', 'neon', '000_bootstrap.sql'), 'utf8');
  await client.query(bootstrap);

  const files = (await readdir(migrationsDir))
    .filter((name) => /^\d{3}_.+\.sql$/.test(name))
    .sort();

  for (const file of files) {
    const sql = await readFile(path.join(migrationsDir, file), 'utf8');
    await apply(file, sql);
  }

  const check = await client.query(`
    SELECT schemaname, count(*)::int AS tables
    FROM pg_tables
    WHERE schemaname IN ('public', 'trading', 'intel')
    GROUP BY schemaname
    ORDER BY schemaname
  `);
  console.log('schema check:', check.rows);
} finally {
  await client.end();
}
