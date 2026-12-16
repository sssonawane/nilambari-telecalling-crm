// Restore a backup created by scripts/backup.mjs.
// WARNING: this replaces all data in DATABASE_URL.
// Usage: npm run restore -- <backup.sql.gz> --yes
import 'dotenv/config';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';

function findPgTool(name) {
  const exe = process.platform === 'win32' ? `${name}.exe` : name;
  const candidates = [];
  if (process.env.PG_BIN) candidates.push(path.join(process.env.PG_BIN, exe));
  candidates.push(exe);
  if (process.platform === 'win32') {
    const base = 'C:/Program Files/PostgreSQL';
    if (fs.existsSync(base)) {
      for (const v of fs.readdirSync(base).sort().reverse()) candidates.push(path.join(base, v, 'bin', exe));
    }
  }
  for (const c of candidates) {
    const r = spawnSync(c, ['--version'], { encoding: 'utf8' });
    if (r.status === 0) return c;
  }
  throw new Error(`${name} not found. Install PostgreSQL client tools or set PG_BIN.`);
}

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--'));
const confirmed = args.includes('--yes') || process.env.CONFIRM_RESTORE === '1';
if (!file) {
  console.error('Usage: npm run restore -- <backup.sql.gz> --yes');
  process.exit(1);
}
if (!confirmed) {
  console.error('Restore replaces all data in DATABASE_URL. Re-run with --yes to confirm.');
  process.exit(1);
}
const url = process.env.RESTORE_DATABASE_URL || process.env.DATABASE_URL;
if (!url) throw new Error('RESTORE_DATABASE_URL or DATABASE_URL is not set');
if (!fs.existsSync(file)) throw new Error(`Backup file not found: ${file}`);

const raw = fs.readFileSync(file);
const sql = file.endsWith('.gz') ? zlib.gunzipSync(raw) : raw;
const tmp = path.join(os.tmpdir(), `nilambari-restore-${Date.now()}.sql`);
fs.writeFileSync(tmp, sql);

const psql = findPgTool('psql');
const reset = spawnSync(
  psql,
  ['--dbname', url, '-v', 'ON_ERROR_STOP=1', '-c', 'DROP SCHEMA public CASCADE; CREATE SCHEMA public;'],
  { encoding: 'utf8' },
);
if (reset.status !== 0) {
  console.error('Could not reset schema:', reset.stderr);
  fs.unlinkSync(tmp);
  process.exit(1);
}
const restore = spawnSync(psql, ['--dbname', url, '-v', 'ON_ERROR_STOP=1', '-f', tmp], { encoding: 'utf8' });
fs.unlinkSync(tmp);
if (restore.status !== 0) {
  console.error('Restore failed:', restore.stderr);
  process.exit(1);
}
console.log(`Restore completed from ${file}`);
