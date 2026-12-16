# Deployment package for NILAMBARI TELECALLING CRM

This folder prepares the existing verified app for a public server. It does not deploy anything by itself. No cloud server, domain, SMS or WhatsApp service is purchased by these files.

## 1. Recommended hosting (lowest monthly cost)

| Option | Location | Monthly cost | Notes |
|---|---|---:|---|
| OVHcloud VPS-1 | Mumbai | about USD 4.54 + GST (about INR 450) | Cheapest monthly option found. 2 vCPU, 4 GB RAM, 40 GB NVMe, 500 GB traffic. |
| Hostinger KVM 1 | India | INR 499 for 24 months, then INR 799 | More traffic (4 TB). Best if you prefer India billing and a longer prepaid term. |
| FasterHost Starter | India | INR 674, no annual lock-in | 2 vCPU, 4 GB RAM, 40 GB NVMe. Good if you do not want a long contract. |

Recommended first choice for lowest cost: **OVHcloud VPS-1 in Mumbai**. Recommended first choice for simple India billing: **Hostinger KVM 1**.

Estimated production total for a small pilot:

| Item | Cost |
|---|---:|
| VPS | INR 450 to INR 799 per month |
| Domain name | INR 800 to INR 1,200 per year (about INR 70 to INR 100 per month) |
| Off-site backup storage | INR 0 to INR 200 per month |
| SMS and WhatsApp messages | Extra, only after credentials are added |
| **Planning total** | **about INR 520 to INR 1,100 per month** |

Do not buy a server, domain or paid service until you approve it.

## 2. What you must provide

- Cloud account approval and payment method.
- A domain name, or approval to use a free subdomain for HTTPS.
- PostgreSQL admin password.
- App role password.
- Owner login ID, mobile number and password.
- Optional SMS provider credentials.
- Optional WhatsApp Business Cloud API credentials.

## 3. Server layout

- App runs on `127.0.0.1:4100` on the VPS.
- Caddy or nginx listens on ports 80 and 443 and forwards to the app.
- PostgreSQL runs on the same VPS or a managed database.
- KYC files are stored in `/var/lib/nilambari/uploads/kyc`.
- Backups are stored in `/var/lib/nilambari/backups` and copied off-site.

## 4. Exact setup steps

### Step A - Provision the VPS

1. Create an Ubuntu 24.04 LTS VPS in Mumbai or another India region.
2. Add your SSH key.
3. Point your domain DNS A record to the VPS public IP.
4. Do not open PostgreSQL port 5432 to the internet.

### Step B - Install software

```bash
sudo bash deploy/scripts/install-ubuntu.sh
```

This installs Node.js 22, PostgreSQL 16, Caddy, creates the `nilambari` system user, creates the upload and backup folders, and opens only ports 22, 80 and 443.

### Step C - Create the database and app role

As PostgreSQL admin:

```bash
sudo -u postgres psql -f deploy/scripts/setup-postgres.sql
```

Edit the password in that SQL file before you run it. Keep tables owned by the admin role. Do not grant `CREATE` on schema `public` to `nilambari_app`.

### Step D - Configure environment

```bash
sudo mkdir -p /etc/nilambari
sudo cp deploy/env.production.example /etc/nilambari/nilambari.env
sudo nano /etc/nilambari/nilambari.env
sudo chmod 600 /etc/nilambari/nilambari.env
```

Fill every value. Use strong random secrets. Set `APP_URL` and `CLIENT_ORIGIN` to your HTTPS domain.

### Step E - Deploy the app

```bash
sudo mkdir -p /opt/nilambari
sudo chown nilambari:nilambari /opt/nilambari
sudo -u nilambari git clone <your-private-repo-url> /opt/nilambari/telecalling-crm
cd /opt/nilambari/telecalling-crm
sudo -u nilambari bash deploy/scripts/deploy.sh
```

The deploy script installs packages, builds the app, runs migrations with the admin database URL, and restarts the service.

### Step F - Create the Owner

```bash
cd /opt/nilambari/telecalling-crm
OWNER_LOGIN_ID=owner OWNER_MOBILE=98XXXXXXXX OWNER_NAME="Owner" OWNER_PASSWORD='strong-password' \
  sudo -u nilambari bash deploy/scripts/create-owner.sh
```

### Step G - Start and enable the service

```bash
sudo cp deploy/systemd/nilambari-crm.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now nilambari-crm
sudo systemctl status nilambari-crm
```

### Step H - Configure HTTPS

Edit `/etc/caddy/Caddyfile` using `deploy/caddy/Caddyfile` as the template, then:

```bash
sudo systemctl reload caddy
```

Caddy will get and renew the TLS certificate automatically.

### Step I - Schedule backups

```bash
sudo crontab -e
```

Add:

```text
0 2 * * * cd /opt/nilambari/telecalling-crm && /usr/bin/npm run backup >> /var/log/nilambari-backup.log 2>&1
0 3 * * * /opt/nilambari/telecalling-crm/deploy/scripts/backup-offsite.sh
```

Then copy backups to another disk or cloud storage every day.

## 5. URLs after deployment

- Public CRM URL: `https://your-domain.example`
- Public caller registration URL: `https://your-domain.example/register`
- Health check: `https://your-domain.example/api/health`

No public URL exists until a server and domain are provisioned.

## 6. Security status

- App role is not a superuser and cannot bypass RLS.
- Tables stay owned by the PostgreSQL admin role.
- KYC files are outside the public static folder and use random names with restricted permissions.
- Production mode disables development OTP and setup links.
- Cookies are `HttpOnly`, `Secure` and `SameSite=Lax` in production.
- HTTPS is required in production.
- SMS and WhatsApp are marked `NOT CONFIGURED` until real credentials are added.
- No real customer KYC, Religare ID or payment was processed during deployment preparation.

## 7. Backup status

- Local backup and restore were tested successfully.
- Production backup script uses `BACKUP_DATABASE_URL`.
- Restore script uses `RESTORE_DATABASE_URL`.
- Daily automatic backup scheduling is prepared but not active because no server exists yet.
- Off-site copy is required and is not configured yet.

## 8. External-network test status

- Local production-mode test: passed.
- Browser and mobile layout checks from earlier QA: passed.
- External-network test: not run yet because no public server exists.

## 9. Docker option

A Dockerfile and `docker-compose.yml` are included. They are optional. The manual VPS steps above are the recommended path for the lowest cost.
