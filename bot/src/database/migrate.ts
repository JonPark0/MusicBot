import { readdir, readFile } from 'node:fs/promises';
import type { Pool } from 'pg';
import { logger } from '../utils/logger.ts';

// db/migrations/NNN_*.sql next to package.json (bot/ in the repo, /app in the image),
// applied once each in filename order. DB 규칙 v1 (JonPark0/docker_dev_conventions).
const MIGRATIONS_URL = new URL('../../db/migrations/', import.meta.url);
const LOCK = "hashtext(current_database() || ':migrate')";

/**
 * Apply pending migrations, each in its own transaction, recorded in schema_migrations.
 * Forward-only; an advisory lock serialises concurrent starts. Returns the files applied.
 */
export async function runMigrations(pool: Pool): Promise<string[]> {
  const client = await pool.connect();
  const applied: string[] = [];
  try {
    await client.query(`SELECT pg_advisory_lock(${LOCK})`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename   TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);
    const done = new Set(
      (await client.query<{ filename: string }>('SELECT filename FROM schema_migrations')).rows.map((r) => r.filename),
    );
    const files = (await readdir(MIGRATIONS_URL)).filter((f) => f.endsWith('.sql')).sort();
    for (const file of files) {
      if (done.has(file)) continue;
      const sql = await readFile(new URL(file, MIGRATIONS_URL), 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [file]);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw new Error(`migration ${file} failed: ${(err as Error).message}`, { cause: err });
      }
      logger.info(`[migrate] applied ${file}`);
      applied.push(file);
    }
  } finally {
    await client.query(`SELECT pg_advisory_unlock(${LOCK})`).catch(() => {});
    client.release();
  }
  return applied;
}
