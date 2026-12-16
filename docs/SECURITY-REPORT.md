# Security Report

This report lists the controls implemented and what was actually tested. Tests ran against a real PostgreSQL database and real HTTP server (`tests/acceptance.test.ts`).

## Controls implemented

| Area | Control |
| --- | --- |
| Passwords | bcrypt hash (cost 11). Plain-text passwords are never stored or logged. Minimum 8 characters with a letter and a number. |
| Registration | Mobile OTP: 6 digits, HMAC-SHA256 hash stored (never plain), 5-minute expiry, max 5 attempts, single use, 60-second resend cooldown, rate limit. |
| Approval | After admin approval the caller must set a new password through a random 48-hour single-use token. Permanent passwords are never sent by SMS. |
| Sessions | JWT access token in an httpOnly SameSite=Lax cookie (20 minutes, carries a session ID checked against `sessions` on every request) + opaque refresh token stored only as SHA-256 hash in `sessions` (30 days, rotated on refresh). |
| Revocation | Logout revokes that session immediately (access and refresh tokens stop working) and writes a `LOGOUT` audit entry. Block, unblock, password change, admin approval and password reset revoke all sessions and increment `users.token_version`. |
| Authorization | `authenticate` + `requireRole` on every protected router. Caller routes derive the caller ID from the session, never from request parameters. Every caller-owned read/write query includes `caller_id = session user`. |
| IDOR | Payment receipt, lead update, daily report update and ID status all return 404 for records owned by another caller (tested). |
| RLS | Row Level Security enabled on `leads`, `daily_reports`, `id_registrations`, `commissions`, `payments`, `audit_logs`, `kyc_documents`. API sets `app.user_id` / `app.role` per transaction. Policies are effective when the app connects as a non-superuser role without BYPASSRLS (see DEPLOYMENT.md). |
| Workflow separation | Callers cannot create or change ID applications, commissions, payments or KYC data. Server routes reject them, and database triggers (`leads_caller_guard_trg`, `id_reg_caller_guard_trg`, `commissions_caller_guard_trg`, `payments_caller_guard_trg`, `kyc_documents_caller_guard_trg`) also reject direct changes made with `app.role = CALLER`. A trigger locks handed-off leads for callers. |
| KYC document security | Documents stored outside the public static folder in `uploads/kyc/` with random 16-byte names and file mode 0600. Magic-byte check allows only JPEG/PNG/WebP/PDF, max 5 MB. List/download/delete routes require Admin or Owner. Callers get 403. Upload, download/view and delete are written to the append-only audit log. |
| CSRF | Origin check on POST/PUT/PATCH/DELETE (`originGuard`) plus SameSite cookies. Cross-site Origin is rejected with `CSRF_BLOCKED` (tested). |
| Rate limiting | Global 600 req/min per IP; login 60 per 15 min; OTP endpoints 20 per 15 min; per-OTP attempt limit in DB. |
| SQL injection | All queries use parameterised placeholders. Search input is bound, never concatenated. Tested with an injection string in the callers search. |
| Commission integrity | `commissions.id_registration_id` is UNIQUE. Verification checks existing commission first and returns 409 on repeat; a direct duplicate insert is rejected by the database (tested). Only Admin/Owner can verify, and only after KYC_VERIFIED. Callers cannot set lead status `ID_SUCCESSFUL` (tested). Commission is linked to the original lead's caller and mismatches are rejected. |
| Payment integrity | Transaction with `SELECT … FOR UPDATE` on the caller; overpayment rejected; duplicate UTR index (case-insensitive); identical-entry check; only Admin/Owner can record (tested). |
| Audit log | Append-only enforced by a database trigger that raises on UPDATE/DELETE (tested with direct SQL). Callers cannot access the admin audit API. |
| File uploads | Profile photo: JPEG/PNG/WebP magic-byte check, 2 MB limit, random stored filename, never publicly served, served only to owner or staff through an authenticated route. KYC documents: JPEG/PNG/WebP/PDF magic-byte check, 5 MB limit, Admin/Owner only, audited access. |
| Input validation | Zod schemas for registration, leads, daily reports, passwords; server-side mobile normalisation; date validation; numeric bounds. |
| Headers | Helmet, `x-powered-by` disabled, JSON body limit 3 MB. |
| Secrets | Server-side environment variables only. `/api/auth/public/config` exposes only boolean configuration flags. Owner data export and admin caller APIs never include password hashes. |
| Account blocking | Block requires a reason, records reason + admin + time, revokes sessions, increments token_version, blocks login and refresh, keeps all business records. Owner cannot be blocked; Admin cannot block Admin. |
| Production secrets | Server refuses to start in production with missing/short JWT/SESSION secrets (<16 chars). |

## Test results (automated)

| Check | Result |
| --- | --- |
| Caller cannot call Admin or Owner APIs (9 endpoints) | PASS (403) |
| Admin cannot call Owner-only APIs (4 endpoints) | PASS (403) |
| Unauthenticated requests refused | PASS (401) |
| Tampered JWT refused | PASS (401) |
| Caller B cannot read or update Caller A's lead | PASS (404) |
| Caller B cannot download Caller A's receipt | PASS (404) |
| Caller B sees zero of A's commissions, payments, reports | PASS |
| Blocked caller loses active session immediately | PASS (403 ACCOUNT_BLOCKED) |
| Blocked caller refresh token revoked | PASS (401) |
| Blocked caller login refused | PASS (403) |
| Admin cannot block Owner or Admin | PASS (403) |
| Cross-site Origin on POST rejected | PASS (403 CSRF_BLOCKED) |
| SQL injection string in search | PASS (parameterised, table intact) |
| Audit UPDATE/DELETE rejected by trigger | PASS |
| Password hashes absent from admin responses and owner export | PASS |
| Caller cannot submit ID applications or call KYC/ID admin endpoints | PASS (403) |
| Caller cannot change handed-off leads or admin-controlled KYC/ID fields | PASS (403/409, plus DB trigger) |
| Caller cannot list or download KYC documents | PASS (403) |
| Admin document download is audited | PASS |
| Duplicate ID application, duplicate verification and duplicate commission insert refused | PASS (409 / database unique error) |
| Rejected KYC and rejected ID create no commission | PASS |
| 25 sample callers isolation matrix (login, own leads, cross-edit, admin access, dashboards) | PASS |
| Token reuse after password set | PASS (rejected) |
| Weak password / password mismatch rejected | PASS |

## Not verified / known limits

- SMS delivery and WhatsApp Cloud API delivery were not tested against live providers because no credentials exist in this workspace. Provider failure is recorded as `FAILED` or `QUEUED`, never `SENT`.
- RLS policies were applied, but the local development connection uses the `postgres` superuser (bypasses RLS). To rely on RLS, connect with a non-superuser role as described in `docs/DEPLOYMENT.md`.
- No independent penetration test or load test with 25 simultaneous users was run. The API uses a pool of 20 connections (configurable).
- HTTPS, HSTS and production cookie `Secure` behaviour depend on the reverse proxy and `NODE_ENV=production`.
- Profile photo upload limit is also enforced by the global 3 MB JSON limit.
- The new database guard triggers were tested through the API paths and the duplicate-commission SQL check, but were not separately tested with direct SQL under a non-superuser role.
