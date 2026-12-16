import { config } from './config.js';
import { createApp } from './app.js';
import { runMigrations } from './migrate.js';
import { pool } from './db.js';
import { ensureUploadDir } from './uploads.js';

async function main() {
  ensureUploadDir();
  if (config.autoMigrate) {
    const applied = await runMigrations();
    if (applied.length) console.log(`[migrate] applied: ${applied.join(', ')}`);
  } else {
    console.log('[migrate] skipped (AUTO_MIGRATE=false). Run npm run migrate with the migration database URL before start.');
  }
  const app = createApp();
  const server = app.listen(config.port, config.host, () => {
    console.log(`NILAMBARI TELECALLING CRM server listening on http://${config.host}:${config.port}`);
  });
  const shutdown = async () => {
    server.close();
    await pool.end().catch(() => undefined);
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch(async (err) => {
  console.error('[startup] failed:', err?.message || err);
  await pool.end().catch(() => undefined);
  process.exit(1);
});
