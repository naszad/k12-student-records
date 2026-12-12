import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import pg from 'pg';

const { Client } = pg;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

dotenv.config({ path: path.join(rootDir, '.env') });

const databaseUrl =
  process.env.DATABASE_URL ??
  'postgresql://k12_admin:k12_admin_pass@localhost:5432/k12_records';

async function applySqlFile(client, filePath, label) {
  const sql = fs.readFileSync(filePath, 'utf8');
  console.log(`Applying ${label}...`);
  await client.query(sql);
}

async function ensureLogin(client, role, connectionString) {
  const exists = await client.query(
    'SELECT rolsuper, rolcreaterole, rolcreatedb, rolbypassrls FROM pg_roles WHERE rolname = $1',
    [role],
  );
  if (exists.rowCount) {
    if (Object.values(exists.rows[0]).some(Boolean)) throw new Error(`Unsafe privileges on ${role}`);
    return; // Never reset a pre-existing login's password on a migration.
  }
  if (!connectionString) throw new Error(`A database URL is required to provision ${role}`);
  const url = new URL(connectionString);
  if (url.username !== role || !url.password) throw new Error(`Invalid database URL for ${role}`);
  await client.query(
    `CREATE ROLE ${pg.escapeIdentifier(role)} LOGIN PASSWORD ${pg.escapeLiteral(decodeURIComponent(url.password))}`,
  );
}

async function applyDrizzleMigrations(client) {
  const drizzleDir = path.join(rootDir, 'drizzle');
  if (!fs.existsSync(drizzleDir)) {
    throw new Error('Missing ./drizzle directory. Run `npm run db:generate` first.');
  }

  await client.query(`
    CREATE TABLE IF NOT EXISTS "__drizzle_migrations_custom" (
      "tag" TEXT PRIMARY KEY,
      "applied_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  const files = fs
    .readdirSync(drizzleDir)
    .filter((name) => name.endsWith('.sql'))
    .sort();

  for (const file of files) {
    const existing = await client.query(
      'SELECT 1 FROM "__drizzle_migrations_custom" WHERE tag = $1',
      [file],
    );
    if (existing.rowCount && existing.rowCount > 0) {
      console.log(`Skipping already applied migration: ${file}`);
      continue;
    }

    const sql = fs.readFileSync(path.join(drizzleDir, file), 'utf8');
    console.log(`Applying Drizzle migration: ${file}...`);
    await client.query('BEGIN');
    try {
      await client.query(sql);
      await client.query(
        'INSERT INTO "__drizzle_migrations_custom" (tag) VALUES ($1)',
        [file],
      );
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    }
  }
}

async function main() {
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query("SELECT pg_advisory_lock(hashtext('k12-schema-migrations'))");
    await applySqlFile(
      client,
      path.join(rootDir, 'db', 'sql', '001_bootstrap.sql'),
      'db/sql/001_bootstrap.sql',
    );
    await applyDrizzleMigrations(client);
    await client.query('BEGIN');
    await ensureLogin(client, 'nlq_reader', process.env.NLQ_DATABASE_URL);
    await ensureLogin(client, 'k12_app', process.env.APP_DATABASE_URL);
    await applySqlFile(
      client,
      path.join(rootDir, 'db', 'sql', '002_views_and_roles.sql'),
      'db/sql/002_views_and_roles.sql',
    );
    await client.query('COMMIT');
    console.log('Database schema, views, and roles applied successfully.');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error('Database setup failed:', err);
  process.exit(1);
});
