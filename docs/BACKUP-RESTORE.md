# Backup and Restore

## Automated backup

```bash
cd nilambari-telecalling-crm
npm run backup
```

- Uses `pg_dump` (plain SQL) and gzip. The backup file is saved in `_backups/nilambari-backup-<timestamp>.sql.gz`.
- In production set `BACKUP_DATABASE_URL` to an admin/backup connection. The app role cannot dump RLS-protected tables. If unset, the script falls back to `DATABASE_URL` (development only).
- `BACKUP_DIR` changes the folder; `BACKUP_KEEP` (default 7) sets how many copies are kept; old copies are deleted automatically.
- `PG_BIN` can point to the PostgreSQL `bin` folder (e.g. `C:/Program Files/PostgreSQL/18/bin`). If unset, the script looks in `PATH` and in `C:/Program Files/PostgreSQL/*/bin`.
- The Owner can see the backup file list and run a JSON data export from **Backup & Export** in the app.

### Schedule a daily backup

Linux cron example (02:00 every day):

```
0 2 * * * cd /opt/nilambari-telecalling-crm && /usr/bin/npm run backup >> /var/log/nilambari-backup.log 2>&1
```

Windows Task Scheduler: run `npm run backup` in the project folder daily.

Copy backups to a second location (another disk or cloud storage) because a backup on the same server does not protect against disk loss.

## Restore

**Warning:** restore replaces all data in the database named by `DATABASE_URL`.

```bash
cd nilambari-telecalling-crm
RESTORE_DATABASE_URL="postgresql://backup_admin:password@host:5432/nilambari_crm" \
  npm run restore -- _backups/nilambari-backup-2026-12-16T10-49-47-198Z.sql.gz --yes
```

`RESTORE_DATABASE_URL` falls back to `DATABASE_URL` when unset. Use an admin/backup role, not the app role.

Steps performed by the script:
1. Drops and recreates the `public` schema of the target database.
2. Loads the SQL dump with `psql -v ON_ERROR_STOP=1`.
3. Reports success or the failing error.

After restore, restart the app (`npm start`). Migrations table is included in the backup, so `npm run migrate` will only apply anything newer.

### Restore test (done 16-12-2026, final QA audit)

- Fresh backup `_backups/nilambari-backup-2026-12-16T12-12-40-501Z.sql.gz` (16.9 KB) was restored into separate database `nilambari_qa_restore_20261216`.
- Restored counts matched source exactly: 29 users, 27 leads, 10 ID registrations, 9 commissions, 4 payments, 61 audit rows, 3 KYC documents, 23 sessions, 1 correction token, 9 messages, and all 4 migrations.
- Source database `nilambari_crm` was unchanged. See `docs/TEST-REPORT.md`.

### Before restoring in production

1. Take a fresh backup of the current database first.
2. Stop the app so no one writes during restore.
3. Run restore.
4. Start the app and check: login, caller list, payments, reports.
