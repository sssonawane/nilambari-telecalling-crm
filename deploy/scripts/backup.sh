#!/usr/bin/env bash
set -euo pipefail

APP_DIR=/opt/nilambari/telecalling-crm
ENV_FILE=/etc/nilambari/nilambari.env

set -a
# shellcheck disable=SC1090
. "$ENV_FILE"
set +a

cd "$APP_DIR"
sudo -u nilambari env BACKUP_DATABASE_URL="$BACKUP_DATABASE_URL" BACKUP_DIR="$BACKUP_DIR" BACKUP_KEEP="$BACKUP_KEEP" PG_BIN="$PG_BIN" npm run backup
