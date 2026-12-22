import pg from 'pg';

// Numeric columns arrive as strings by default; keep them as strings to avoid float rounding on money.
// DATABASE_URL should be Neon's pooled connection string for application traffic.
// Use DATABASE_URL_UNPOOLED only for schema migrations and pg_dump/pg_restore.
const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error('DATABASE_URL is required');
export const pool = new pg.Pool({
  connectionString,
  max: Number(process.env.DB_POOL_MAX || 10),
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
  keepAlive: true,
});
pool.on('error', (error) => console.error('Unexpected PostgreSQL pool error:', error.message));
