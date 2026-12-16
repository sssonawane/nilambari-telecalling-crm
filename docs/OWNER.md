# Company Owner Guide

The Owner account has complete access. Only the Owner can manage Admin accounts, change allocation settings, and view the owner-level exports.

## 1. Create the Owner account

The Owner is created from the server terminal, never from a public page:

```bash
cd nilambari-telecalling-crm
OWNER_LOGIN_ID=owner \
OWNER_MOBILE=98XXXXXXXX \
OWNER_NAME="Your Name" \
OWNER_PASSWORD='A-strong-password-with-letters-and-numbers' \
npm run create-owner
```

- Login ID: 4–50 characters (letters, numbers, `. _ -`).
- Mobile: 10-digit Indian number.
- Password: minimum 8 characters, at least one letter and one number.
- Running the command again updates the existing Owner and logs out all Owner sessions.
- The password is not printed. Share it with nobody.

## 2. Log in

Open the app URL, log in with the Owner Login ID and password. You land on **Business Dashboard**.

From the sidebar you can open Callers, All Leads, KYC & ID Processing, Payments & Commission, Reports, Audit Log, SMS/WhatsApp Log, Admin Accounts, Settings, Backup & Export.

## 3. Create Admin accounts

**Admin Accounts → Create Admin**

Fields: Full Name, Login ID, Mobile, Email (optional), Temporary Password.

- Give the temporary password to the Admin in person or by phone. Never post it in a public group.
- The Admin can log in immediately.
- You can Block, Unblock, or issue a Reset Password Link for any Admin.
- Admins cannot block the Owner, change Owner credentials, or transfer ownership.

## 4. Allocation settings

**Settings** shows four amounts (defaults match the business model):

| Item | Default |
| --- | --- |
| ID Price | ₹2,100 |
| Caller / Referral Commission | ₹500 |
| Main Admin Allocation | ₹400 |
| NILAMBARI TEAM Allocation | ₹1,200 |

The three allocations must add up to the ID Price, or the form refuses to save. Changes apply to **future** verifications only and are written to the audit log.

## 5. Business dashboard

Shows total callers (active, pending, blocked), verified IDs, total sales, team allocation, admin allocation, caller commission, paid and pending commission, and total leads.

## 6. Reports and exports

All Admin reports are available to you (caller performance, district-wise, daily/weekly/monthly sales, commission, payment, pending payments, blocked callers) in PDF and CSV.

**Backup & Export → Download JSON Export** downloads users (without password hashes), leads, daily reports, IDs, commissions, payments and audit logs.

Full database backup is a server command: `npm run backup`. See `docs/BACKUP-RESTORE.md`.

## 7. Audit log

Every important action (approvals, blocks, logins, ID verifications, commissions, payments, settings changes, exports) is recorded with user, action, time and record ID. Audit rows cannot be edited or deleted.

## 8. Security rules for the Owner

- Keep the Owner password only with the authorised owner.
- Use a unique strong password and do not reuse it.
- Do not share OTPs or password-setup links.
- Issue a new password link immediately if an account is suspected to be compromised, then block it if needed.
