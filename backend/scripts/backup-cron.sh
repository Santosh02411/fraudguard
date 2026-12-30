#!/usr/bin/env bash
# Scheduled backup + immediate verification. Example crontab (daily 02:15, keep 14):
#   15 2 * * * cd /app && BACKUP_DIR=/backups BACKUP_KEEP=14 bash scripts/backup-cron.sh >> /var/log/fg-backup.log 2>&1
# Exit status is non-zero if the backup or its verification fails, so cron/monitoring can alert on it.
set -euo pipefail
cd "$(dirname "$0")/.."
node scripts/db-backup.js
newest="$(find "${BACKUP_DIR:-./backups}" -maxdepth 1 -type f \( -name 'fraudguard-*.sqlite' -o -name 'fraudguard-*.dump' \) -printf '%T@ %p\n' | sort -rn | head -1 | cut -d' ' -f2-)"
[ -n "$newest" ] || { echo "no backup file found" >&2; exit 1; }
node scripts/db-restore.js "$newest" --verify-only
