#!/usr/bin/env bash
# =============================================================================
# SakuraPay Encrypted PostgreSQL Backup Script (AES-256 via GPG)
# Cron example (daily at 02:00 ICT):
#   0 2 * * * /opt/sakurapay/deploy/scripts/backup-postgres.sh >> /var/log/sakurapay/backup.log 2>&1
# =============================================================================
set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-/var/backups/sakurapay}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="${BACKUP_DIR}/sakurapay_${TIMESTAMP}.sql.gz.gpg"

: "${DATABASE_URL:?DATABASE_URL must be set}"
: "${BACKUP_PASSPHRASE:?BACKUP_PASSPHRASE must be set}"

mkdir -p "${BACKUP_DIR}"
chmod 700 "${BACKUP_DIR}"

echo "[backup] Starting encrypted pg_dump at ${TIMESTAMP}..."
pg_dump "${DATABASE_URL}" --no-owner --no-acl \
  | gzip -9 \
  | gpg --batch --yes --symmetric --cipher-algo AES256 --passphrase "${BACKUP_PASSPHRASE}" -o "${OUT_FILE}"

chmod 600 "${OUT_FILE}"
echo "[backup] Created ${OUT_FILE}"

# Prune backups older than RETENTION_DAYS
find "${BACKUP_DIR}" -type f -name "sakurapay_*.sql.gz.gpg" -mtime +"${RETENTION_DAYS}" -delete
echo "[backup] Retention pruning complete (>${RETENTION_DAYS} days removed)."
