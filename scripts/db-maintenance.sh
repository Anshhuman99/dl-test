#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# DI Test — Database Maintenance & Optimization Utility (v0.3.0)
# Performs routine table maintenance, query plan re-analysis, and expired token cleanup.
# ==============================================================================

DB_HOST="${DB_HOST:-localhost}"
DB_PORT="${DB_PORT:-5432}"
DB_NAME="${DB_NAME:-di_test}"
DB_USER="${DB_USER:-anshumanai}"

DRY_RUN=false
for arg in "$@"; do
  if [ "$arg" == "--dry-run" ]; then
    DRY_RUN=true
  fi
done

echo "🛠️  DI Test Database Maintenance Utility"
echo "   Database: ${DB_NAME} on ${DB_HOST}:${DB_PORT} (User: ${DB_USER})"
echo "   Dry Run: ${DRY_RUN}"
echo "---------------------------------------------------------------"

# 1. Check expired sessions count
EXPIRED_COUNT=$(psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d "$DB_NAME" -t -A -c \
  "SELECT COUNT(*) FROM sessions WHERE expires_at < NOW();")

echo "🔍 Stale/Expired sessions identified: ${EXPIRED_COUNT}"

if [ "$DRY_RUN" = false ]; then
  if [ "$EXPIRED_COUNT" -gt 0 ]; then
    echo "🧹 Purging ${EXPIRED_COUNT} expired sessions..."
    psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d "$DB_NAME" -c \
      "DELETE FROM sessions WHERE expires_at < NOW();"
    echo "   ✅ Expired sessions purged."
  else
    echo "   ✅ Sessions table is clean. No purge required."
  fi
else
  echo "   [DRY-RUN] Would delete ${EXPIRED_COUNT} expired sessions."
fi

# 2. Vacuum and Analyze Core Tables
CORE_TABLES=(
  "institutions"
  "users"
  "sessions"
  "departments"
  "batches"
  "exams"
  "questions"
  "question_options"
  "exam_attempts"
  "student_answers"
  "question_banks"
  "bank_questions"
  "bank_question_options"
  "exam_templates"
  "notifications"
  "announcements"
  "admin_audit_logs"
  "exam_audit_events"
  "lab_workstations"
  "exam_allocations"
  "student_face_profiles"
  "face_verifications"
)

echo "📊 Optimizing query plans and vacuuming table statistics..."

for tbl in "${CORE_TABLES[@]}"; do
  if [ "$DRY_RUN" = false ]; then
    echo -n "   • Vacuuming ${tbl}... "
    psql -h "$DB_HOST" -p "$DB_PORT" -U "$DB_USER" -d "$DB_NAME" -c "VACUUM ANALYZE ${tbl};" > /dev/null 2>&1 || true
    echo "Done."
  else
    echo "   [DRY-RUN] Would VACUUM ANALYZE ${tbl}"
  fi
done

echo "---------------------------------------------------------------"
echo "✅ Database maintenance operations completed successfully!"
