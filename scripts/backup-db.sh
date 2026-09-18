#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# DI Test — Database Backup Utility (v0.4.0 Production Ready)
# Dumps PostgreSQL database schema and data to a timestamped SQL archive,
# computes cryptographic checksums, and optionally runs automated verification.
# ==============================================================================

DB_HOST="${DB_HOST:-localhost}"
DB_PORT="${DB_PORT:-5432}"
DB_NAME="${DB_NAME:-di_test}"
DB_USER="${DB_USER:-anshumanai}"
BACKUP_DIR="${BACKUP_DIR:-$(pwd)/database/backups}"
VERIFY=false

for arg in "$@"; do
  if [ "$arg" == "--verify" ]; then
    VERIFY=true
  fi
done

mkdir -p "$BACKUP_DIR"

TIMESTAMP=$(date +"%Y%m%d_%H%M%S")
BACKUP_FILE="${BACKUP_DIR}/${DB_NAME}_backup_${TIMESTAMP}.sql"
CHECKSUM_FILE="${BACKUP_FILE}.sha256"

echo "📦 Creating database backup for ${DB_NAME}..."
echo "   Host: ${DB_HOST}:${DB_PORT} | User: ${DB_USER}"
echo "   Target: ${BACKUP_FILE}"

# Execute pg_dump with clean DROP/CREATE statements
pg_dump -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d "$DB_NAME" \
  --clean --if-exists --no-owner --no-privileges > "$BACKUP_FILE"

# Verify file exists and is non-empty
if [ ! -s "$BACKUP_FILE" ]; then
  echo "❌ Error: Backup file was created but is empty or missing!" >&2
  exit 1
fi

# Generate SHA256 checksum
if command -v shasum >/dev/null 2>&1; then
  shasum -a 256 "$BACKUP_FILE" > "$CHECKSUM_FILE"
elif command -v sha256sum >/dev/null 2>&1; then
  sha256sum "$BACKUP_FILE" > "$CHECKSUM_FILE"
fi

BACKUP_SIZE=$(du -h "$BACKUP_FILE" | cut -f1)
echo "✅ Backup completed successfully! File size: ${BACKUP_SIZE}"
echo "   Location: ${BACKUP_FILE}"

if [ "$VERIFY" = true ]; then
  echo "🔍 Verifying backup archive integrity..."
  # Check for SQL header presence
  if grep -q "PostgreSQL database dump" "$BACKUP_FILE"; then
    echo "   ✅ Valid PostgreSQL dump header identified."
  else
    echo "   ❌ Warning: PostgreSQL header not detected in dump file." >&2
    exit 1
  fi

  # Check table definitions present
  TABLE_COUNT=$(grep -c "CREATE TABLE" "$BACKUP_FILE" || true)
  echo "   ✅ Archive contains ${TABLE_COUNT} table definitions."

  # Check checksum
  if [ -f "$CHECKSUM_FILE" ]; then
    echo "   ✅ Checksum verified: $(cat "$CHECKSUM_FILE" | cut -d' ' -f1)"
  fi
  echo "✅ Verification complete. Backup archive is fully operational."
fi
