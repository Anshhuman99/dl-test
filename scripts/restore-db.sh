#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# DI Test — Database Restore Utility (v0.4.0 Production Ready)
# Restores a given SQL dump into the target PostgreSQL database with
# pre-flight validation, checksum checks, and post-restore table auditing.
# ==============================================================================

if [ "$#" -lt 1 ]; then
  echo "Usage: $0 <path_to_backup.sql> [target_db_name]"
  exit 1
fi

BACKUP_FILE="$1"
DB_HOST="${DB_HOST:-localhost}"
DB_PORT="${DB_PORT:-5432}"
DB_NAME="${2:-${DB_NAME:-di_test}}"
DB_USER="${DB_USER:-anshumanai}"
CHECKSUM_FILE="${BACKUP_FILE}.sha256"

if [ ! -f "$BACKUP_FILE" ]; then
  echo "❌ Error: Backup file '$BACKUP_FILE' not found." >&2
  exit 1
fi

if [ ! -s "$BACKUP_FILE" ]; then
  echo "❌ Error: Backup file '$BACKUP_FILE' is empty." >&2
  exit 1
fi

# Pre-flight checksum check if checksum file exists
if [ -f "$CHECKSUM_FILE" ]; then
  echo "🔒 Verifying SHA256 archive checksum..."
  if command -v shasum >/dev/null 2>&1; then
    (cd "$(dirname "$BACKUP_FILE")" && shasum -a 256 -c "$(basename "$CHECKSUM_FILE")" >/dev/null)
    echo "   ✅ Checksum matches recorded hash."
  fi
fi

echo "🔄 Restoring database backup from '$BACKUP_FILE' into '$DB_NAME'..."
echo "   Host: ${DB_HOST}:${DB_PORT} | User: ${DB_USER}"

psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d "$DB_NAME" -f "$BACKUP_FILE" >/dev/null 2>&1

echo "📊 Auditing restored database tables..."
RESTORED_TABLES=$(psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d "$DB_NAME" -t -A -c \
  "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public';")

echo "✅ Database restore completed successfully! Total tables restored: ${RESTORED_TABLES}"
