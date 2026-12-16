# Deployment Guide

The app was **not deployed** during this build. These are the steps for the Owner's approved hosting.

## Requirements

- A Linux VPS or cloud instance with Node.js 22+ and PostgreSQL 13+ (managed PostgreSQL such as Neon/RDS/DigitalOcean is fine).
- A domain with HTTPS (Caddy or nginx as reverse proxy).
- Environment variables set on the server (never commit `.env`).

## 1. Prepare PostgreSQL

Run these steps as a PostgreSQL admin role (for example `postgres`). Create a dedicated database and a non-superuser, non-owner application role:

```sql
CREATE ROLE nilambari_app LOGIN PASSWORD 'use-a-strong-password'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
CREATE DATABASE nilambari_crm;
\c nilambari_crm
-- Run migrations first with the admin connection:
--   DATABASE_URL=postgresql://postgres_admin:...@host:5432/nilambari_crm npm run migrate
GRANT CONNECT ON DATABASE nilambari_crm TO nilambari_app;
GRANT USAGE ON SCHEMA public TO nilambari_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO nilambari_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO nilambari_app;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO nilambari_app;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO nilambari_app;
```

Keep tables owned by the admin role. Do not grant `CREATE` on schema `public` to `nilambari_app`. Because `nilambari_app` is not a superuser, not a table owner and does not have BYPASSRLS, the Row Level Security policies are enforced. The API sets `app.user_id` and `app.role` in every authenticated transaction. Verified locally: no context returns 0 leads; a caller sees only own leads and 0 KYC documents; admin sees all; caller write guards reject; DDL is denied.

Connection string:

```
DATABASE_URL=postgresql://nilambari_app:use-a-strong-password@db-host:5432/nilambari_crm
```

## 2. Configure environment

Use server environment variables or a private `.env.prod` file (never commit it) and set:

```
NODE_ENV=production
PORT=4100
APP_URL=https://crm.your-domain.example
CLIENT_ORIGIN=https://crm.your-domain.example
JWT_SECRET=<64-char random hex>
SESSION_SECRET=<64-char random hex>
OTP_PEPPER=<64-char random hex>
DATABASE_URL=postgresql://nilambari_app:...@db-host:5432/nilambari_crm
BACKUP_DATABASE_URL=postgresql://backup_admin:...@db-host:5432/nilambari_crm
RESTORE_DATABASE_URL=postgresql://backup_admin:...@db-host:5432/nilambari_crm
AUTO_MIGRATE=false
UPLOAD_DIR=/var/lib/nilambari/uploads
BACKUP_DIR=/var/lib/nilambari/backups
TRUST_PROXY=1
```

`BACKUP_DATABASE_URL` and `RESTORE_DATABASE_URL` must use an admin/backup role that can bypass RLS. Do not use the app role for `pg_dump` or restore.

SMS (optional): `SMS_PROVIDER=msg91` with `MSG91_AUTH_KEY`, `MSG91_SENDER_ID`, `MSG91_FLOW_TEMPLATE_ID` (or `SMS_PROVIDER=custom` with `SMS_API_URL`, `SMS_API_KEY`).

WhatsApp Cloud API (optional): `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_GRAPH_VERSION`.

In production, the server refuses to start if `JWT_SECRET` or `SESSION_SECRET` is missing or shorter than 16 characters. Development OTP / setup-link display is disabled in production. Cookies are set `Secure` in production, so HTTPS is required.

## 3. Build and run

```bash
npm ci
npm run build
# Run migrations with the admin connection, not the app role:
DATABASE_URL="postgresql://postgres_admin:...@db-host:5432/nilambari_crm" npm run migrate
OWNER_LOGIN_ID=owner OWNER_MOBILE=98XXXXXXXX OWNER_NAME="Owner" OWNER_PASSWORD='...' npm run create-owner
# Start with production env (AUTO_MIGRATE=false skips migrations on start):
node --env-file=.env.prod dist/server/index.js
```

Use a process manager (systemd, pm2 or the Docker image below). The compiled server serves both the API and the built React app on `127.0.0.1:4100`. In production, cookies are `Secure` and `HttpOnly`, so HTTPS is required.

## 4. Reverse proxy (Caddy example)

```
crm.your-domain.example {
  encode gzip
  reverse_proxy 127.0.0.1:4100
}
```

Forward client IP (`TRUST_PROXY=1`) so rate limiting and logs see the real address.

## 5. Docker (optional)

```bash
docker build -t nilambari-crm .
docker run -d --name nilambari-crm --env-file .env -p 127.0.0.1:4100:4100 \
  -v nilambari-uploads:/data/uploads -v nilambari-backups:/data/backups nilambari-crm
```

The image expects `DATABASE_URL` to point to a reachable PostgreSQL server.

## 6. Post-deploy checks

1. `GET /api/health` returns `{"ok":true,"db":"up"}`.
2. Log in as Owner, create an Admin.
3. Register a test caller, receive a real OTP SMS, approve, set password, log in.
4. Verify a test ID, record a partial payment, download and print the PDF receipt.
5. Check **Audit Log** and **SMS / WhatsApp Log**.
6. Run `BACKUP_DATABASE_URL=... npm run backup` and confirm the file appears in `BACKUP_DIR`.
7. Schedule daily backups and copy them off the server.
8. Verify RLS with the app role: `SELECT count(*) FROM leads;` with no context must return 0; a caller context must return only own leads.

## 7. Updating

```bash
npm ci
npm run build
npm run migrate
# restart the process
```

Migrations are idempotent (`schema_migrations` table).

## Railway free deployment

For a zero-cost deployment, see `deploy/RAILWAY.md`. It covers the Railway free plan, Neon free PostgreSQL, the Railway volume for KYC files, the free Railway URL, and the custom domain limitation.
