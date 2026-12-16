// Full PostgreSQL backup (plain SQL, gzip). Usage: npm run backup
import 'dotenv/config';
import fs from 'node:fs';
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
      const versions = fs.readdirSync(base).sort().reverse();
      for (const v of versions) candidates.push(path.join(base, v, 'bin', exe));
    }
  }
  for (const c of candidates) {
    const r = spawnSync(c, ['--version'], { encoding: 'utf8' });
    if (r.status === 0) return c;
  }
  throw new Error(`${name} not found. Install PostgreSQL client tools or set PG_BIN.`);
}

const url = process.env.BACKUP_DATABASE_URL || process.env.DATABASE_URL;
if (!url) throw new Error('BACKUP_DATABASE_URL or DATABASE_URL is not set');
const dir = path.resolve(process.env.BACKUP_DIR || './_backups');
fs.mkdirSync(dir, { recursive: true });
const keep = Number(process.env.BACKUP_KEEP) || 7;
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const gzPath = path.join(dir, `nilambari-backup-${stamp}.sql.gz`);

const pgDump = findPgTool('pg_dump');
const res = spawnSync(
  pgDump,
  ['--format=plain', '--no-owner', '--no-privileges', '--dbname', url],
  { encoding: 'buffer', maxBuffer: 512 * 1024 * 1024 },
);
if (res.status !== 0) {
  console.error('pg_dump failed:', res.stderr ? res.stderr.toString() : res.error?.message);
  process.exit(1);
}
const gz = zlib.gzipSync(res.stdout);
fs.writeFileSync(gzPath, gz);

// Prune old backups
const files = fs
  .readdirSync(dir)
  .filter((f) => /^nilambari-backup-.*\.sql(\.gz)?$/.test(f))
  .sort()
  .reverse();
for (const f of files.slice(keep)) fs.unlinkSync(path.join(dir, f));

console.log(`Backup created: ${gzPath} (${(gz.length / 1024).toFixed(1)} KB, keep ${keep})`);
