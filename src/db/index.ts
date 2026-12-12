import { drizzle } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import { runtimePool } from './runtime';
import * as schema from './schema';

const globalForDb = globalThis as unknown as {
  appPool?: Pool;
};

export const appPool = globalForDb.appPool ?? runtimePool('k12_app', process.env.APP_DATABASE_URL);

if (process.env.NODE_ENV !== 'production') {
  globalForDb.appPool = appPool;
}

export const db = drizzle(appPool, { schema });
export * from './schema';
