import { Pool } from 'pg';

export function runtimePool(role: 'nlq_reader' | 'k12_app', url: string | undefined) {
  const production = process.env.NODE_ENV === 'production' && process.env.K12_LOCAL_DEMO !== '1';
  const pool = new Pool({
    connectionString: url,
    connectionTimeoutMillis: 5000,
    statement_timeout: role === 'nlq_reader' ? 5000 : 10000,
    max: role === 'nlq_reader' ? 8 : 5,
    async onConnect(client) {
      if (!url || (production && ['k12_app_pass', 'nlq_reader_pass'].includes(new URL(url).password))) {
        throw new Error(`Configure a dedicated database URL for ${role}.`);
      }
      const { rows } = await client.query(
        `SELECT current_user = $1 AND session_user = $1 AND NOT
          (rolsuper OR rolcreatedb OR rolcreaterole OR rolbypassrls) AS permitted
         FROM pg_roles WHERE rolname = current_user`,
        [role],
      );
      if (!rows[0]?.permitted) throw new Error(`Expected restricted database role ${role}.`);
    },
  });
  pool.on('error', (error) => console.error('Idle database connection failed', role, error.name));
  return pool;
}
