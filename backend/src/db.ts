import { Pool } from 'pg';
import dotenv from 'dotenv';

dotenv.config();

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is required. Check your .env file.');
}

// Railway can leave requests waiting a long time when the database connection is
// unavailable. Finite pool/query timeouts make those failures visible instead of
// presenting as an endless loading screen in the frontend.
export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  connectionTimeoutMillis: 5000,
  idleTimeoutMillis: 30000,
  query_timeout: 8000,
  statement_timeout: 8000,
  max: Number(process.env.PG_POOL_MAX || 10)
});

pool.on('connect', () => console.info('[DB] PostgreSQL client connected'));
pool.on('error', (error) => console.error('[DB] Unexpected idle PostgreSQL client error:', error));
