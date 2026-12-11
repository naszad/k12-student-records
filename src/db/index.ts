import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema';

const globalForDb = globalThis as unknown as {
  adminPool?: Pool;
};

export const adminPool =
  globalForDb.adminPool ??
  new Pool({
    connectionString:
      process.env.DATABASE_URL ??
      'postgresql://k12_admin:k12_admin_pass@localhost:5432/k12_records',
    max: 10,
  });

if (process.env.NODE_ENV !== 'production') {
  globalForDb.adminPool = adminPool;
}

export const db = drizzle(adminPool, { schema });
export * from './schema';
