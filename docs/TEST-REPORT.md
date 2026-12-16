# Test Report

Date: 16-12-2026 (updated after the Caller/Admin workflow change and final browser QA audit)
Environment: Windows, Node v24.16.0, PostgreSQL 18.6 (local cluster on port 5433), test database `nilambari_crm_test`.
Test upload folder: a temporary OS folder (`nilambari-crm-test-uploads-<pid>`), removed after the run.

## Automated tests

Command: `npm test` (runs `tests/acceptance.test.ts` against a real HTTP server and real PostgreSQL database, applying migrations `001_init.sql`, `002_rls.sql`, `003_workflow.sql`, `004_registration_correction.sql`).

Result: **21 tests, 21 pass, 0 fail** (1 parent suite with 20 subtests).

| # | Acceptance test | Result |
| --- | --- | --- |
| 1 | Owner login and Admin creation | PASS |
| 2 | Public config reports SMS not configured (no fake delivery) | PASS |
| 3 | Caller self-registration, OTP verification, unique Caller ID (NIL-CALL-0001), admin notification, duplicate mobile blocked, pending login refused | PASS |
| 4 | Admin approves; caller must set password via secure link; token single use; weak password refused; login works | PASS |
| 5 | Registration rejection flow | PASS |
| 6 | Second active caller created | PASS |
| 7 | Daily report validation (answered > total, total mismatch), duplicate date refused, edit + audit | PASS |
| 8 | Lead creation requires customer consent; duplicate mobile detection (own and other caller); caller cannot set KYC/ID statuses; caller isolation; admin sees all | PASS |
| 9 | Caller cannot submit ID applications (403 ID_ADMIN_ONLY); caller hands lead to Admin; lead locked for caller (409 LEAD_LOCKED); Admin starts KYC; KYC verify blocked without document; Admin uploads PDF KYC document; caller cannot list/download KYC documents; Admin download audited; KYC_VERIFIED; Admin creates ID application + reference; duplicate application refused; no commission before verification; verification creates exactly one ₹500 commission linked to the original caller/lead; repeat verification and direct duplicate commission refused; lead and ID status become ID_SUCCESSFUL; caller sees only status, no document data; caller dashboard shows successful ID, KYC progress, performance | PASS |
| 9b | Rejected KYC requires reason, cannot create ID application; caller cannot reopen KYC/ID; rejected ID requires reason, creates no commission, sets lead ID_REJECTED; Admin can reopen rejected KYC; Admin dashboard workflow counts and caller-wise successful IDs/commission | PASS |
| 10 | Overpayment refused, partial payment, pending balance update, duplicate UTR refused, caller cannot record payment, receipt PDF starts with %PDF, IDOR on receipt blocked, WhatsApp receipt share link | PASS |
| 11 | Block revokes access immediately, login refused, refresh revoked, records preserved, block without reason refused, unblock restores access | PASS |
| 12 | Role matrix, tampered JWT, CSRF origin guard, SQL injection search, Owner/Admin protections | PASS |
| 13 | Caller daily/weekly/monthly reports + share + PDF/CSV export; all 7 admin reports; sales allocation 2100 = 500 + 400 + 1200; owner dashboard | PASS |
| 14 | Commission change requires reason, cannot go below paid amount, audit recorded; settings sum validation; owner export without hashes; backup listing | PASS |
| 15 | Required audit actions present (including KYC_STATUS_UPDATED, KYC_DOCUMENT_UPLOADED, KYC_DOCUMENT_VIEWED, ID_APPLICATION_CREATED, ID_APPLICATION_UPDATED, ID_VERIFIED, ID_REJECTED, COMMISSION_GENERATED); audit rows immutable via trigger; caller denied audit API | PASS |
| 16 | 25 sample callers: all log in, each sees only own lead/report/dashboard, cross-caller edit returns 404, admin access returns 403, admin sees 25+ leads | PASS |
| 17 | Password change revokes old sessions; re-login works | PASS |
| 18 | Health check; migrations idempotent | PASS |
| 19 | Registration application number, Request Correction, correction note required, login refused, correction link check/edit/resubmit, token reuse refused, notification/audit, approval/set-password/login | PASS |

### Workflow coverage summary

- Full path tested: Caller creates lead (with consent) → hands to Admin → Admin performs KYC → uploads document → KYC_VERIFIED → Admin submits ID application → ID_SUCCESSFUL → ₹500 commission automatically credited to the correct caller once.
- Rejected KYC tested (reason required, no ID application allowed).
- Rejected ID tested (reason required, lead ID_REJECTED, no commission).
- Duplicate leads tested (own and other caller).
- Duplicate ID application and duplicate commission tested (API and database unique index).
- Unauthorized access tested: caller cannot submit ID applications, cannot change KYC/ID statuses, cannot list or download KYC documents, cannot access admin routes.

### Notes from the run

- Two test payloads were updated after the consent rule was added: duplicate-lead tests now send `consentConfirmed: true`. The product correctly refused consent-less leads with 400 `CONSENT_REQUIRED`.
- The caller dashboard computes daily/weekly/monthly performance sequentially on one database transaction to avoid concurrent queries on the same client.

## Build and runtime checks

| Check | Result |
| --- | --- |
| `npm run build` (server compile + Vite bundle) | PASS |
| `npm test` | PASS, 21/21 |
| `npm run migrate` on the development database | Applied `003_workflow.sql` and `004_registration_correction.sql` (application numbers backfilled, correction tokens/status added) |
| `npm start` + `/api/health` | `{"ok":true,"db":"up"}` |

## Final browser QA audit (16-12-2026)

Performed in the running app at `http://127.0.0.1:4100` with the packaged Chromium browser. All customer/caller data and documents were fictional. No passwords, OTPs, tokens or dev links are stored in the screenshots.

| Flow / check | Result |
| --- | --- |
| New caller registration: Details → Review → Edit Information → Confirm & Send OTP → OTP (development-only OTP box; SMS not configured, so no fake delivery) → Done | PASS. Application `NIL-APP-0026`, Caller Reference `NIL-CALL-0026`, status PENDING APPROVAL |
| Admin Request Correction → 7-day link → edit and resubmit → PENDING → Approve | PASS. Status became `CORRECTION_REQUIRED`, corrected address saved, approved with Login ID + secure password setup link |
| Admin Reject on separate registration | PASS. `NIL-APP-0027` / `NIL-CALL-0027` rejected; login refused |
| Approved caller secure password setup and first login | PASS. Registration password rejected after setup; new password login succeeded |
| Caller lead with mandatory consent | PASS. Save blocked without consent; lead added after consent; handed to Admin; lead locked for caller |
| Admin KYC upload and status | PASS. Fictional PDF consent form and ID proof uploaded; KYC_IN_PROGRESS → KYC_VERIFIED |
| ID application → ID_PENDING → ID_SUCCESSFUL | PASS. Application saved, updated to ID_PENDING, verified with fictional reference; lead/ID status ID_SUCCESSFUL; exactly one ₹500 commission shown in Admin and Caller views |
| Separate ID rejection | PASS. Fictional second lead rejected with reason; lead ID_REJECTED; no commission created |
| Role/security live probes | PASS 73/73: unauthenticated 401; caller 403 on admin/owner APIs, KYC docs, commissions, payments; admin 403 on owner APIs; owner cannot use caller API; caller isolation; old password refused; rejected login 403; logout revokes access immediately and refresh token; audit actions present |
| All screens and navigation | PASS. All Admin, Owner and Caller pages opened with data; mobile 390×844 checked for all caller/admin pages plus registration; no page-level horizontal overflow; hamburger sidebar opens/closes; modals fit viewport |
| Migrations, constraints, triggers, RLS policies | PASS. 4 migrations applied; 60 CHECK/UNIQUE/FK constraints; 9 triggers; 14 RLS policies on 7 tables; 0 duplicate/mismatched/unverified commissions |
| Backup + restore | PASS. Fresh backup `_backups/nilambari-backup-2026-12-16T12-12-40-501Z.sql.gz` (16.9 KB); restored to separate `nilambari_qa_restore_20261216`; all row counts and 4 migrations matched source; source DB unchanged |

Screenshots: `qa-screenshots/01`–`17`.

### Issues found during browser audit and fixed

1. Admin KYC ID section showed blank caller login (`Application active for caller .`) and toast showed `caller undefined`; now uses the lead's caller Login ID.
2. In development mode the approval confirmation modal stayed open behind/over the dev link box; now the modal closes and the list with dev link is visible.
3. Development-only setup/correction links used `APP_URL` (`localhost:5173`) even when the app was served on `http://127.0.0.1:4100`; dev response links now use the request origin.
4. Logout revoked the refresh session but the access token stayed valid until its 20-minute expiry, and logout was not audited; access tokens now carry a session ID checked on every request, and logout revokes the session immediately and writes `LOGOUT` to the audit log.
5. Owner "Temporary Password" field was visible text; changed to a masked password input.

## Remaining limitations

- SMS and WhatsApp Cloud API calls were not tested against live providers (no credentials). The development OTP/link boxes are shown only when not in production and SMS is not configured.
- The local development server still connects as `postgres` (superuser). Production/pilot must use the dedicated `nilambari_app` role; RLS was verified with that role (see below).
- Large file uploads, image KYC documents and mobile file-picker behaviour were not exhaustively tested; small fictional PDFs were uploaded through the UI.
- Payment recording was verified by automated tests and Admin page inspection; no new payment was recorded during the browser run (existing seeded payments were left untouched).
- No load test with 25 simultaneous users was run.
- The owner/admin pages at 390×844 were checked with navigation, tables and caller modal; every individual report filter combination was not re-run on mobile.

## Production readiness verification (16-12-2026)

- Fresh pre-change backup: `_backups/nilambari-backup-2026-12-16T12-22-07-005Z.sql.gz`.
- Dedicated role `nilambari_app` created with `NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS`; tables remain owned by `postgres`; DML/sequence grants only, no `CREATE` on schema `public`.
- RLS verified directly as `nilambari_app`: no context returned 0 leads; caller context returned 2 own leads, 0 KYC documents, 1 own commission, 0 foreign leads; admin context returned 27 leads and 3 KYC documents; caller UPDATE on KYC and INSERT into commissions were rejected by guard triggers; DDL was denied.
- Production-mode server (`NODE_ENV=production`, `AUTO_MIGRATE=false`, app role, pilot database `nilambari_pilot`, port 4200) verified: secure HttpOnly cookies, no `devOtp` in registration response, no `devSetupUrl` in reset-link response, SMS/WhatsApp reported not configured, full lead → consent → handover → KYC upload → KYC_VERIFIED → ID_PENDING → ID_SUCCESSFUL → one ₹500 commission → ₹100 payment → PDF receipt → caller/admin/owner reports → audit → logout revocation. 111/112 script checks passed; the one failure was a script assertion that expected caller fields not returned by the caller leads API, and a focused re-check confirmed caller B sees only its own 1 lead (`caller_id` match).
- Pilot backup/restore: backup `_backups/nilambari-backup-2026-12-16T12-47-35-393Z.sql.gz` (18.8 KB) restored to `nilambari_pilot_restore`; both databases matched: 30 users, 28 leads, 11 ID registrations, 10 commissions, 5 payments, 80 audit rows, 4 KYC documents, 29 sessions, 12 messages.
- Production env file `.env.prod` created with generated 64-hex secrets and app-role URL; it is gitignored and not committed. Replace placeholder `APP_URL`/`CLIENT_ORIGIN` and database host/credentials for the real server.
- SMS provider (MSG91/custom) and WhatsApp Cloud API modules are prepared but not configured; no live message was sent. Manual WhatsApp share links (`wa.me`) work.
