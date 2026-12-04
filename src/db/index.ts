import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

export function isPostgresConfigured(): boolean {
  return Boolean(
    process.env.DB_HOST &&
      process.env.DB_USER &&
      process.env.DB_NAME &&
      process.env.DB_PASSWORD !== undefined
  );
}

export function getPgPool(): Pool | null {
  if (!isPostgresConfigured()) {
    return null;
  }
  if (!global._postgresPool) {
    const sslMode = (process.env.DB_SSL || '').toLowerCase();
    const ssl =
      sslMode === 'true' || sslMode === '1' || sslMode === 'require'
        ? { rejectUnauthorized: false }
        : false;

    global._postgresPool = new Pool({
      host: process.env.DB_HOST,
      port: process.env.DB_PORT ? Number(process.env.DB_PORT) : 5432,
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
      database: process.env.DB_NAME,
      ssl,
      max: 10,
      connectionTimeoutMillis: 8000,
    });

    global._postgresPool.on('error', (err) => {
      console.error('Unexpected error on idle SQL pool client:', err);
    });
  }
  return global._postgresPool;
}

export function getDb() {
  const pool = getPgPool();
  if (!pool) return null;
  return drizzle(pool, { schema });
}
