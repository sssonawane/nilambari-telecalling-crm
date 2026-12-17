# NILAMBARI TELECALLING CRM

Religare DigiPay · Maharashtra statewide telecalling management system for **NILAMBARI TEAM**.

Three separated roles: **Company Owner**, **Admin**, **Telecaller**. Bilingual (Marathi + English) responsive web app.

## Stack

| Layer | Choice |
| --- | --- |
| Frontend | React 19 + TypeScript + Vite + React Router |
| Backend | Node.js (22+) + Express 5 + TypeScript |
| Database | PostgreSQL (SQL migrations, parameterised queries through `pg`, Row Level Security on caller-owned tables) |
| Auth | JWT access cookie (20 min, httpOnly) + rotating refresh session in DB (30 days), bcrypt password hashes, session revocation on block |
| PDF / CSV | pdfkit receipts and reports, CSV export |
| SMS / WhatsApp | Provider adapters (MSG91 or custom HTTP SMS; WhatsApp Cloud API) + manual `wa.me` share |

> **ORM note:** the brief listed Prisma as preferred. This build uses `pg` with plain SQL migrations (`db/migrations/*.sql`) instead of Prisma, because the repository already carried an unreleased Prisma 8 RC and the SQL route is simpler to audit. The PostgreSQL schema and migrations are complete and tested.

## Folder layout

```
nilambari-telecalling-crm/
  db/migrations/            001_init.sql, 002_rls.sql, 003_workflow.sql, 004_registration_correction.sql
  src/server/               Express API (routes/, auth, sms, whatsapp, pdf, reports…)
  src/client/               React app (AuthPages, CallerPages, AdminPages, OwnerPages)
  scripts/                  backup.mjs, restore.mjs
  tests/acceptance.test.ts  Automated acceptance + security tests
  docs/                     Owner, Admin, Caller (Marathi), security, test, backup, deployment guides
```

## First-time setup

Requirements: Node.js 22+ and PostgreSQL 13+.

```bash
cd nilambari-telecalling-crm
npm install
cp .env.example .env        # then edit DATABASE_URL and the 3 secrets
```

Generate secrets:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Run for each of `JWT_SECRET`, `SESSION_SECRET`, `OTP_PEPPER`.

### Database

Create a database and set `DATABASE_URL`, for example:

```
DATABASE_URL=postgresql://crm_user:strongpassword@localhost:5432/nilambari_crm
```

Then run migrations (also run automatically when the server starts):

```bash
npm run migrate
```

### Local development database used in this workspace

A separate PostgreSQL 18 cluster is in `.pgdata/` (port **5433**, trust auth, development only). Start it in its own terminal:

```bash
"/c/Program Files/PostgreSQL/18/bin/postgres.exe" -D "D:/NashikJobConnect/nilambari-telecalling-crm/.pgdata" -p 5433 -h 127.0.0.1
```

`.env` already points to `postgresql://postgres@127.0.0.1:5433/nilambari_crm`. Do not use this trust-auth cluster in production.

> The workspace's system PostgreSQL service on port 5432 has an unknown password and was not modified.

### Create the Company Owner

```bash
OWNER_LOGIN_ID=owner OWNER_MOBILE=98XXXXXXXX OWNER_NAME="Owner Name" OWNER_PASSWORD='<strong password>' npm run create-owner
```

There are no default credentials. The command does not print the password.

### Run

```bash
npm run dev      # API :4100 + Vite :5174 (open http://localhost:5174)
# or production-style, single port:
npm run build && npm start   # http://127.0.0.1:4100
```

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | API + Vite dev server |
| `npm run build` | Compile server + bundle client |
| `npm start` | Run compiled server (serves the client) |
| `npm run migrate` | Apply SQL migrations |
| `npm run create-owner` | Create or update the Owner account |
| `npm run seed-test-callers` | Create 25 dummy callers with dummy data (refuses in production) |
| `npm run backup` | Full `pg_dump` backup to `_backups/*.sql.gz` |
| `npm run restore -- <file> --yes` | Restore a backup (replaces all data) |
| `npm test` | Automated acceptance/security tests on `nilambari_crm_test` |

## Environment variables

See `.env.example`. Key variables:

- `DATABASE_URL`, `PORT`, `APP_URL`, `CLIENT_ORIGIN`
- `JWT_SECRET`, `SESSION_SECRET`, `OTP_PEPPER`
- `SMS_PROVIDER` (`msg91` or `custom`) with provider keys — optional
- `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN` — optional
- `BACKUP_DIR`, `BACKUP_KEEP`, `PG_BIN`

## Feature summary

- **Self registration**: full form, automatic Caller ID `NIL-CALL-0001`, admin notification, PENDING status. SMS OTP is optional (`REGISTRATION_OTP_ENABLED=true` with SMS configured). Without OTP, mobile verification is `PENDING_MANUAL_VERIFICATION`.
- **Approval**: Admin manually marks the mobile number verified (Admin only), then approves or rejects. On approval the caller gets Login ID + secure password-setup link (48 hours). Permanent passwords are never sent by SMS.
- **Blocking**: immediate session revocation and token invalidation, login refused, records preserved, reason/actor/time stored, SMS notification queued/sent, unblock supported.
- **Business workflow (16-12-2026 change)**: Caller generates leads only (name, mobile, optional WhatsApp, district, taluka, business, interest/remarks, follow-up date, customer consent) and submits them to Admin. After handoff the lead is locked for the caller. Admin performs KYC (statuses NOT_STARTED, DOCUMENTS_PENDING, KYC_IN_PROGRESS, KYC_SUBMITTED, KYC_VERIFIED, KYC_REJECTED), stores KYC documents in an Admin-only secure store, submits ID applications (NOT_APPLIED, APPLICATION_SUBMITTED, ID_PENDING, ID_SUCCESSFUL, ID_REJECTED) through the KYC & ID Processing screen, records official references, and verifies IDs. Only Admin-verified ID_SUCCESSFUL creates exactly one ₹500 caller commission linked to the original lead and caller.
- **Caller**: dashboard with leads generated, interested leads, follow-ups, leads under Admin processing, KYC progress, successful IDs, commission earned/paid/pending and daily/weekly/monthly performance; manual daily call reports; own leads (global duplicate mobile check, consent required, lock after handoff); read-only KYC & ID status of own leads (no KYC documents or sensitive identity details); own commission/payment history, receipt PDF and WhatsApp share, own reports + export.
- **Admin/Owner**: all callers, leads, KYC & ID Processing workflow, commission adjustments with audit, partial payments (UPI / Bank Transfer, UTR duplicate check, overpayment guard), PDF receipts, 7 admin reports with PDF/CSV export, audit log, SMS/WhatsApp log, notifications. Admin dashboard shows workflow counts and caller-wise successful IDs and commission.
- **Owner**: everything Admin has, plus admin account management, allocation settings, JSON data export, backup listing.
- **Security**: server-side role checks on every route, ownership filters in SQL on every caller query, RLS policies on caller-owned tables and Admin-only KYC documents, database triggers that block callers from changing ID applications/commissions/payments/KYC data even if they bypass the API, CSRF origin guard, rate limiting, parameterised SQL, audit logs append-only, no secrets exposed to the client.
- **Currency/Timezone/Date**: INR, Asia/Kolkata, DD-MM-YYYY in UI and PDFs.

## Honest status of integrations

- **SMS**: no provider credentials are configured in this workspace. The app queues messages in `message_queue` with status `QUEUED` and shows `smsConfigured: false`. It never reports an SMS as sent. In development mode (non-production, no provider) the OTP and password-setup link are shown on screen to allow testing. Configure `SMS_PROVIDER` + keys to send real SMS.
- **WhatsApp**: WhatsApp Cloud API is optional. Report and receipt sharing uses manual `wa.me` links, which work without credentials.
- **Hosting**: not deployed. Nothing was published publicly.

## Docs

- `docs/OWNER.md` — Owner setup and controls
- `docs/ADMIN.md` — Admin daily operations
- `docs/CALLER-MARATHI.md` — Caller guide in Marathi
- `docs/SECURITY-REPORT.md` — Security controls and test results
- `docs/TEST-REPORT.md` — Automated and manual test results
- `docs/BACKUP-RESTORE.md` — Backup and restore
- `docs/DEPLOYMENT.md` — Deployment steps
