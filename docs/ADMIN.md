# Admin Guide

Admin has full operational control: callers, leads, KYC and ID processing, commissions, payments, receipts, reports and the audit log. Callers generate leads only; Admin handles all customer KYC and ID work. Admin cannot change the Owner account.

## Daily checklist

1. Log in at the app URL with your Admin Login ID and password.
2. Open **Dashboard** and read the Notifications list.
3. Review **PENDING** caller registrations.
4. Open **KYC & ID Processing** and process leads handed over by callers: KYC, documents, ID application, verification or rejection.
5. Record any commission payments you have actually paid.
6. Check the pending payment report.

## 1. Approve or reject callers

**Callers → filter PENDING → Review**

- Confirm the name, mobile (shown as Verified), district and address.
- **Approve**: status becomes ACTIVE. The caller receives an SMS with their Login ID and a secure password-setup link (48 hours). The caller must set their own password before logging in.
- **Reject**: enter a reason. The caller is notified and cannot log in.

If SMS is not configured, the app says so and does not claim an SMS was sent. In development mode only, a setup link is shown so you can pass it on.

## 2. Block or unblock a caller

**Callers → Block** (or from the caller's Review window).

- Select a common reason or type your own: Incorrect work, Fake leads, Duplicate leads, Fraudulent activity, Misbehavior, Violation of company rules, Unauthorized activity, Other.
- Blocking takes effect immediately: active sessions are revoked, refresh tokens are invalidated, and login is refused.
- All leads, daily reports, ID records, commissions and payments are kept.
- Reason, Admin name and time are saved and written to the audit log.
- **Unblock** after review. The caller can log in again.
- Only the Owner can block an Admin.

Use **Reset Password Link** if a caller forgets the password or the account is suspected to be misused.

## 3. Leads

**All Leads** shows every lead from every caller. You can filter by search and status. You can edit notes, follow-up date, customer fields and basic lead statuses. KYC, ID application and ID statuses are changed only in **KYC & ID Processing**.

Lead statuses: `NEW_LEAD`, `CONTACTED`, `INTERESTED`, `FOLLOW_UP`, `HANDED_TO_ADMIN`, `KYC_IN_PROGRESS`, `KYC_COMPLETED`, `ID_APPLICATION_SUBMITTED`, `ID_SUCCESSFUL`, `ID_REJECTED`, `NOT_INTERESTED`.

A caller can edit a lead only until it is handed to Admin. After handoff it is locked for the caller.

## 4. KYC & ID Processing

**KYC & ID Processing** lists leads by stage. Open a lead to work through three steps:

1. **KYC Processing**: set KYC status `NOT_STARTED`, `DOCUMENTS_PENDING`, `KYC_IN_PROGRESS`, `KYC_SUBMITTED`, `KYC_VERIFIED` or `KYC_REJECTED`. A remark/reason is required for `KYC_REJECTED`. At least one KYC document must be uploaded before `KYC_VERIFIED`. `KYC_VERIFIED` moves the lead to `KYC_COMPLETED`.
2. **KYC Documents**: choose a document type (Consent Form, Business Proof, ID Proof, Address Proof, Photo, Other), upload JPEG/PNG/WebP/PDF up to 5 MB, download or delete. Documents are stored in `uploads/kyc` with random file names and file permissions 0600. Only Admin/Owner can list or download them. Every upload, view/download and delete is written to the audit log. Collect only documents that are necessary and legally authorised.
3. **ID Application & Verification**: after `KYC_VERIFIED`, submit an ID application with optional application reference, date, customer payment status and ID status (`APPLICATION_SUBMITTED` or `ID_PENDING`). Update the official application reference or pending status. Reject with a required reason (sets `ID_REJECTED`, no commission). **Mark ID Successful** requires the official ID reference and sets `ID_SUCCESSFUL`; only then the system:
  - marks the ID registration VERIFIED with verifier and time,
  - creates exactly one ₹500 caller commission (duplicates are blocked by a database unique constraint) linked to the original lead and caller,
  - sets lead `status = ID_SUCCESSFUL` and `id_status = ID_SUCCESSFUL`,
  - writes ID_VERIFIED and COMMISSION_GENERATED to the audit log.

ID statuses: `NOT_APPLIED`, `APPLICATION_SUBMITTED`, `ID_PENDING`, `ID_SUCCESSFUL`, `ID_REJECTED`.

**Reject** needs a reason and creates no commission. A rejected ID application can be replaced by a new application after review.

The Admin dashboard shows workflow counts (new leads, assigned, interested, KYC pending, documents pending, KYC completed, applications submitted, successful IDs, rejected IDs) and a caller-wise table of successful IDs and commission.

Callers never see KYC documents or sensitive identity details. They see only the status of their own leads.

Commission entries can be adjusted in **Payments & Commission → Commission Entries → Change**. A reason is required. The change is refused if it would make paid commission larger than earned commission, and is written to the audit log.

## 5. Record payments

**Payments & Commission → Payments → Record Payment**

Fields: Caller, Amount (₹), Payment Date, Method (UPI/Google Pay/PhonePe or Bank Transfer), UTR / Transaction Reference, Remarks.

Rules enforced by the server:

- Only Admin/Owner can record payments.
- Partial payments are allowed.
- Amount cannot exceed the caller's pending commission.
- The same UTR / transaction reference cannot be recorded twice.
- An identical duplicate entry (same caller, amount, date, method, UTR) is refused.
- Each payment gets a receipt number `NIL-PAY-000001` and a PDF receipt (View / PDF / print).
- The caller's pending balance updates automatically, and a payment confirmation SMS is queued or sent.

## 6. Reports

**Reports** tabs:

- Caller Performance
- District-wise Performance
- Sales (grouped daily / weekly / monthly)
- Commission Report
- Payment Report
- Pending Payment Report
- Blocked Caller Report

Pick the date range, then **Export PDF** or **Export CSV**.

## 7. Audit log and message log

**Audit Log** lists all recorded actions with time, user, role, action, record and details. The filter box matches the action name (e.g. `CALLER_BLOCKED`, `PAYMENT_RECORDED`). Audit rows are append-only.

**SMS / WhatsApp Log** shows every message with status `SENT`, `QUEUED` or `FAILED`. `QUEUED` means no provider is configured; the message was not delivered.
