import { defineConfig } from 'drizzle-kit';
import * as dotenv from 'dotenv';

dotenv.config();

const dbHost = process.env.DB_HOST || 'localhost';
const dbPort = process.env.DB_PORT ? Number(process.env.DB_PORT) : 5432;
const dbName = process.env.DB_NAME || 'multiphysics_sim';
const user = process.env.DB_ADMIN_USER || process.env.DB_USER || 'postgres';
const password = process.env.DB_ADMIN_PASSWORD ?? process.env.DB_PASSWORD ?? '';
const sslMode = (process.env.DB_SSL || '').toLowerCase();
const ssl =
  sslMode === 'true' || sslMode === '1' || sslMode === 'require'
    ? { rejectUnauthorized: false }
    : false;

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  schemaFilter: ['public'],
  dbCredentials: {
    host: dbHost,
    port: dbPort,
    user,
    password,
    database: dbName,
    ssl,
  },
  verbose: true,
});
