import type { Pool } from 'pg';
import { runtimePool } from './runtime';

const globalForReadonly = globalThis as unknown as {
  readonlyPool?: Pool;
};

export const readonlyPool = globalForReadonly.readonlyPool ?? runtimePool('nlq_reader', process.env.NLQ_DATABASE_URL);

if (process.env.NODE_ENV !== 'production') {
  globalForReadonly.readonlyPool = readonlyPool;
}

/** Execute a validated, row-bounded query in the same transaction for both NLQ entry points. */
export async function executeReadOnly(sql: string) {
  const client = await readonlyPool.connect();
  let discard = false;
  try {
    await client.query('BEGIN READ ONLY');
    await client.query("SET LOCAL statement_timeout = '5000ms'");
    await client.query("SET LOCAL lock_timeout = '1000ms'");
    const result = await client.query(sql);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => { discard = true; });
    throw error;
  } finally {
    client.release(discard);
  }
}
