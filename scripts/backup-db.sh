#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# DI Test — Database Backup Utility
# Dumps PostgreSQL database schema and data to a timestamped SQL archive.
# ==============================================================================

DB_HOST="${DB_HOST:-localhost}"
DB_PORT="${DB_PORT:-5432}"
DB_NAME="${DB_NAME:-di_test}"
DB_USER="${DB_USER:-anshumanai}"
BACKUP_DIR="${BACKUP_DIR:-$(pwd)/database/backups}"

mkdir -p "$BACKUP_DIR"

TIMESTAMP=$(date +"%Y%m%d_%H%M%S")
BACKUP_FILE="${BACKUP_DIR}/${DB_NAME}_backup_${TIMESTAMP}.sql"

echo "📦 Creating database backup for ${DB_NAME}..."
echo "   Host: ${DB_HOST}:${DB_PORT} | User: ${DB_USER}"
echo "   Target: ${BACKUP_FILE}"

pg_dump -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d "$DB_NAME" \
  --clean --if-exists --no-owner --no-privileges > "$BACKUP_FILE"

BACKUP_SIZE=$(du -h "$BACKUP_FILE" | cut -f1)
echo "✅ Backup completed successfully! File size: ${BACKUP_SIZE}"
echo "   Location: ${BACKUP_FILE}"
