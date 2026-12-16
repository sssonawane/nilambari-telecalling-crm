import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from './db.js';

const here = path.dirname(fileURLToPath(import.meta.url));

export function migrationsDir(): string {
  // Works from src/server (tsx) and dist/server (compiled).
  const candidates = [
    path.resolve(here, '../../db/migrations'),
    path.resolve(here, '../../../db/migrations'),
    path.resolve(process.cwd(), 'db/migrations'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(dir)) return dir;
  }
  throw new Error('db/migrations folder not found');
}

export async function runMigrations(target: { query: (sql: string, params?: unknown[]) => Promise<any> } = pool): Promise<string[]> {
  await target.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name text PRIMARY KEY,
    applied_at timestamptz NOT NULL DEFAULT now()
  )`);
  const dir = migrationsDir();
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  const applied: string[] = [];
  for (const file of files) {
    const exists = await target.query('SELECT 1 FROM schema_migrations WHERE name = $1', [file]);
    if (exists.rows.length > 0) continue;
    const sql = fs.readFileSync(path.join(dir, file), 'utf8');
    const client = 'connect' in target ? await (target as any).connect() : target;
    try {
      if ('connect' in target) await (client as any).query('BEGIN');
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations(name) VALUES ($1)', [file]);
      if ('connect' in target) await (client as any).query('COMMIT');
      applied.push(file);
    } catch (err) {
      if ('connect' in target) await (client as any).query('ROLLBACK');
      throw new Error(`Migration ${file} failed: ${(err as Error).message}`);
    } finally {
      if ('connect' in target) (client as any).release();
    }
  }
  return applied;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  runMigrations()
    .then((applied) => {
      console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Database is up to date.');
      return pool.end();
    })
    .catch((err) => {
      console.error(err.message);
      process.exit(1);
    });
}
