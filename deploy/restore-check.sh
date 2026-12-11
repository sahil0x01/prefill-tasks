#!/usr/bin/env bash
# Prove a backup restores: load it into a throwaway database and count what came back.
# Never touches the live schema. A backup you haven't restored is a hope, not a backup.
#
#   PG_CONTAINER=… PG_USER=… ./deploy/restore-check.sh backups/tasks-….dump
#   ADMIN_URL=postgres://…/postgres ./deploy/restore-check.sh backups/tasks-….dump
set -euo pipefail
dump="${1:?usage: restore-check.sh <dump file>}"
schema="${DATABASE_SCHEMA:-prefill_tasks}"
scratch="restore_check_$$"

if [[ -n "${PG_CONTAINER:-}" ]]; then
  : "${PG_USER:?set PG_USER with PG_CONTAINER}"
  psql_()    { docker exec -i "$PG_CONTAINER" psql -U "$PG_USER" -v ON_ERROR_STOP=1 "$@"; }
  restore_() { docker exec -i "$PG_CONTAINER" pg_restore -U "$PG_USER" --no-owner -d "$scratch" < "$dump"; }
  psql_scratch() { docker exec -i "$PG_CONTAINER" psql -U "$PG_USER" -d "$scratch" -At -v ON_ERROR_STOP=1 "$@"; }
else
  : "${ADMIN_URL:?set ADMIN_URL (a connection to the postgres database) or PG_CONTAINER}"
  base="${ADMIN_URL%/*}"
  psql_()    { psql "$ADMIN_URL" -v ON_ERROR_STOP=1 "$@"; }
  restore_() { pg_restore --no-owner -d "$base/$scratch" "$dump"; }
  psql_scratch() { psql "$base/$scratch" -At -v ON_ERROR_STOP=1 "$@"; }
fi

psql_ -c "CREATE DATABASE $scratch" >/dev/null
trap 'psql_ -c "DROP DATABASE IF EXISTS $scratch" >/dev/null' EXIT
restore_
users=$(psql_scratch -c "SELECT count(*) FROM $schema.users")
records=$(psql_scratch -c "SELECT count(*) FROM $schema.records")
migrations=$(psql_scratch -c "SELECT count(*) FROM $schema._sqlx_migrations")
echo "restored $dump: $users users, $records records, $migrations migrations applied"
[[ "$migrations" -ge 1 ]] || { echo "restore looks empty or wrong" >&2; exit 1; }
