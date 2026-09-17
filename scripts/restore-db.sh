#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# DI Test — Database Restore Utility
# Restores a given SQL dump into the target PostgreSQL database.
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

if [ ! -f "$BACKUP_FILE" ]; then
  echo "❌ Error: Backup file '$BACKUP_FILE' not found."
  exit 1
fi

echo "🔄 Restoring database backup from '$BACKUP_FILE' into '$DB_NAME'..."
echo "   Host: ${DB_HOST}:${DB_PORT} | User: ${DB_USER}"

psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d "$DB_NAME" -f "$BACKUP_FILE"

echo "✅ Database restore completed successfully!"
