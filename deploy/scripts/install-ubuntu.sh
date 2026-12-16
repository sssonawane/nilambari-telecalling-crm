#!/usr/bin/env bash
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then
  echo "Run this script as root."
  exit 1
fi

apt-get update
apt-get install -y ca-certificates curl gnupg lsb-release ufw

install -d -m 0755 /etc/apt/keyrings
curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key | gpg --dearmor -o /etc/apt/keyrings/nodesource.gpg
echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_22.x nodistro main" > /etc/apt/sources.list.d/nodesource.list
apt-get update
apt-get install -y nodejs

apt-get install -y postgresql postgresql-contrib

curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | tee /etc/apt/sources.list.d/caddy-stable.list
apt-get update
apt-get install -y caddy

if ! id -u nilambari >/dev/null 2>&1; then
  useradd --system --create-home --shell /bin/bash nilambari
fi

install -d -o nilambari -g nilambari -m 0750 /var/lib/nilambari
install -d -o nilambari -g nilambari -m 0750 /var/lib/nilambari/uploads
install -d -o nilambari -g nilambari -m 0750 /var/lib/nilambari/uploads/kyc
install -d -o nilambari -g nilambari -m 0750 /var/lib/nilambari/backups
install -d -m 0755 /etc/nilambari

ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable

echo "Install complete. Node: $(node --version), npm: $(npm --version), Postgres: $(psql --version)"
