import { Pool } from 'pg';

const globalForReadonly = globalThis as unknown as {
  readonlyPool?: Pool;
};

/**
 * Restricted PostgreSQL connection pool authenticating as the read-only
 * `nlq_reader` role (default_transaction_read_only = on, statement_timeout = 5000ms).
 */
export const readonlyPool =
  globalForReadonly.readonlyPool ??
  new Pool({
    connectionString:
      process.env.NLQ_DATABASE_URL ??
      'postgresql://nlq_reader:nlq_reader_pass@localhost:5432/k12_records',
    max: 8,
  });

if (process.env.NODE_ENV !== 'production') {
  globalForReadonly.readonlyPool = readonlyPool;
}
