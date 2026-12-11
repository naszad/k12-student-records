import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema';

const globalForDb = globalThis as unknown as {
  adminPool?: Pool;
};

function createAdminPool(): Pool {
  const pool = new Pool({
    connectionString:
      process.env.DATABASE_URL ??
      'postgresql://k12_admin:k12_admin_pass@localhost:5432/k12_records',
    max: 10,
  });
  pool.on('error', (err) => {
    console.warn('Admin PostgreSQL pool idle client error (will reconnect):', err.message);
  });
  return pool;
}

export const adminPool = globalForDb.adminPool ?? createAdminPool();

if (process.env.NODE_ENV !== 'production') {
  globalForDb.adminPool = adminPool;
}

export const db = drizzle(adminPool, { schema });
export * from './schema';
