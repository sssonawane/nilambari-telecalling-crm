# Railway deployment for NILAMBARI TELECALLING CRM

This guide uses the existing verified app. It does not rebuild the app.

## 1. Railway account status

I cannot open your Railway account from here. You must perform these steps:

1. Open https://railway.com/dashboard.
2. Click "Login" or "Continue with GitHub".
3. Use the GitHub account you used before. The known GitHub username is `sssonawane`.
4. After login, check "Projects" for any old project.
5. Do not delete any old project or data.
6. If the account is not linked to GitHub, Railway will ask you to link it.

Tell me after login:
- Whether an old project exists.
- The project name.
- Whether it already uses a free domain or custom domain.

## 2. Free plan limits

Railway Free plan:
- $0 per month, no credit card.
- $5 of usage each month. Unused credit does not roll over.
- 1 project, up to 3 services.
- Up to 1 vCPU and 0.5 GB RAM per service.
- Services sleep after 5 to 10 minutes without outbound traffic.
- 1 volume of 0.5 GB.
- 1 bucket with up to 10 GB-month on the free credit.
- 1 free `*.up.railway.app` domain per service.
- No custom domains for container services on the free plan.
- No cron jobs on the free plan.

Railway Trial plan for new accounts:
- 30 days.
- $5 credit once.
- Higher limits.
- 1 custom domain.
- No credit card.

Important: A free container service cannot use `crm.nashikjobconnect.dpdns.org`. It can use a free `*.up.railway.app` URL. A custom domain needs the Hobby plan ($5 per month) or the 30-day trial.

## 3. Recommended free setup

Use these services in one Railway project:
1. App service: Node.js app from this repository.
2. Database: Neon free PostgreSQL, or Railway Postgres if you prefer one provider.
3. Volume: mount at `/data/uploads` for KYC documents and photos.
4. Bucket: optional, if you later want S3-style storage.

For lowest cost and more database storage, use Neon free PostgreSQL.

## 4. Prepare the repository

The app folder is `nilambari-telecalling-crm`. If your GitHub repository root is this folder, deploy it directly. If your GitHub repository root is the parent folder, set Railway "Root Directory" to `nilambari-telecalling-crm`.

Do not commit `.env`, `.env.prod`, or real secrets.

## 5. Create the Neon database

1. Open https://neon.tech and log in with GitHub.
2. Create a project.
3. Open the SQL editor.
4. Run `deploy/neon-setup.sql` after changing passwords.
5. Copy these connection strings:
   - App: `postgresql://nilambari_app:password@host/neondb?sslmode=require`
   - Admin: `postgresql://nilambari_admin:password@host/neondb?sslmode=require`

Use the database name you created. Keep both passwords private.

## 6. Create the Railway project

1. In Railway, click "New Project".
2. Choose "Deploy from GitHub repo".
3. Select your repository.
4. If needed, set Root Directory to `nilambari-telecalling-crm`.
5. Add a Volume and mount it at `/data/uploads`.
6. Add a Bucket if you want extra storage.

Railway will build using `railway.json`.

## 7. Set environment variables in Railway

Set these in the app service variables:

```text
NODE_ENV=production
HOST=0.0.0.0
PORT=4100
AUTO_MIGRATE=false
APP_URL=https://your-service.up.railway.app
CLIENT_ORIGIN=https://your-service.up.railway.app
JWT_SECRET=<64 hex characters>
SESSION_SECRET=<64 hex characters>
OTP_PEPPER=<64 hex characters>
DATABASE_URL=postgresql://nilambari_app:password@neon-host/neondb?sslmode=require
MIGRATION_DATABASE_URL=postgresql://nilambari_admin:password@neon-host/neondb?sslmode=require
BACKUP_DATABASE_URL=postgresql://nilambari_admin:password@neon-host/neondb?sslmode=require
RESTORE_DATABASE_URL=postgresql://nilambari_admin:password@neon-host/neondb?sslmode=require
TRUST_PROXY=1
UPLOAD_DIR=/data/uploads
BACKUP_DIR=/data/uploads/backups
BACKUP_KEEP=7
SMS_PROVIDER=
WHATSAPP_PHONE_NUMBER_ID=
WHATSAPP_ACCESS_TOKEN=
```

Generate secrets with:
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

SMS and WhatsApp stay empty until real credentials are provided.

## 8. Start command

`railway.json` already uses this start command:

```text
sh -c "DATABASE_URL=\"$MIGRATION_DATABASE_URL\" npm run migrate && node dist/server/index.js"
```

This runs migrations as the admin role, then starts the app as the normal app process. The app reads `DATABASE_URL` from the environment.

## 9. Create the Owner

After the first successful deploy, run this as a Railway one-off command or locally with the admin database URL:

```bash
OWNER_LOGIN_ID=owner OWNER_MOBILE=98XXXXXXXX OWNER_NAME="Owner" OWNER_PASSWORD='strong-password' npm run create-owner
```

If you run it locally, set `DATABASE_URL` to `MIGRATION_DATABASE_URL` first.

## 10. Public URLs

- Free Railway URL: `https://your-service.up.railway.app`
- Caller registration URL: `https://your-service.up.railway.app/register`
- Health check: `https://your-service.up.railway.app/api/health`

## 11. Custom domain

The domain `nashikjobconnect.dpdns.org` uses DigitalPlat DNS:
- Nameservers: `dns1.digitalplat.org` and `dns2.digitalplat.org`.

The subdomain `crm.nashikjobconnect.dpdns.org` does not exist yet.

To use it:
1. Upgrade Railway to Hobby, or use the 30-day trial.
2. In Railway, open the app service and add custom domain `crm.nashikjobconnect.dpdns.org`.
3. Railway will show a CNAME target.
4. In DigitalPlat DNS, add a CNAME record:
   - Name: `crm`
   - Value: the Railway target
   - TTL: Auto
5. Wait for DNS propagation and TLS certificate.

If you stay on the free plan, use the Railway URL only.

## 12. KYC storage

KYC files are stored in the mounted volume at `/data/uploads/kyc`. They are private and served only through the app. The 0.5 GB volume is enough for a small pilot. If more storage is needed, use a Railway Bucket, but that requires S3 client code changes.

## 13. Backup status

- Run backups manually with `npm run backup`.
- The free plan has no cron jobs.
- You can use an external free cron service to call a protected backup endpoint, or run backups manually.
- Neon also provides 6 hours of instant restore on the free plan.
- Copy backup files off the server after each run.

## 14. External testing

After deployment:
1. Open the Railway URL from a mobile phone on mobile data.
2. Log in as Owner.
3. Register a test caller.
4. Create a test lead.
5. Upload fictional KYC documents as Admin.
6. Run the ID verification test flow.
7. Confirm the commission is exactly ₹500.
8. Check two-caller isolation.
9. Download a payment receipt.
10. Run a backup and confirm the file exists.

## 15. Actual monthly cost

- Railway: $0 on the free plan.
- Neon: $0 on the free plan.
- Domain: $0.
- SMS and WhatsApp: $0 until credentials are added.
- Total: $0 per month, within free limits.

Limitations:
- Services sleep when idle.
- Free plan has no custom domains for container services.
- Free database compute is limited to 100 CU-hours per month.
- Free volume is 0.5 GB.
