#!/usr/bin/env bash
set -euo pipefail

APP_DIR=/opt/nilambari/telecalling-crm
ENV_FILE=/etc/nilambari/nilambari.env
FILE="${1:-}"

if [ -z "$FILE" ]; then
  echo "Usage: $0 /path/to/backup.sql.gz"
  exit 1
fi

set -a
# shellcheck disable=SC1090
. "$ENV_FILE"
set +a

cd "$APP_DIR"
echo "This will replace all data in the production database."
read -r -p "Type YES to continue: " confirm
if [ "$confirm" != "YES" ]; then
  echo "Cancelled."
  exit 1
fi

systemctl stop nilambari-crm
sudo -u nilambari env RESTORE_DATABASE_URL="$RESTORE_DATABASE_URL" npm run restore -- "$FILE" --yes
systemctl start nilambari-crm
