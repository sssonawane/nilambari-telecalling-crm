#!/usr/bin/env bash
set -euo pipefail

APP_DIR=/opt/nilambari/telecalling-crm
ENV_FILE=/etc/nilambari/nilambari.env

if [ "$(id -u)" -ne 0 ]; then
  echo "Run this script as root."
  exit 1
fi

set -a
# shellcheck disable=SC1090
. "$ENV_FILE"
set +a

cd "$APP_DIR"
git pull --ff-only
sudo -u nilambari npm ci
sudo -u nilambari npm run build
sudo -u nilambari env DATABASE_URL="$MIGRATION_DATABASE_URL" npm run migrate
systemctl restart nilambari-crm
systemctl --no-pager --full status nilambari-crm
