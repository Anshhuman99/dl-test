#!/usr/bin/env bash
set -euo pipefail

migration_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/migrations"
files=()
for migration in "$migration_dir"/*.sql; do
  files+=(--file="$migration")
done

PGUSER="${POSTGRES_USER:-${PGUSER:-}}" PGDATABASE="${POSTGRES_DB:-${PGDATABASE:-}}" \
  psql -X --set=ON_ERROR_STOP=1 --single-transaction "${files[@]}" "$@"
