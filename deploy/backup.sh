#!/bin/sh
# Takes a pgBackRest backup of the production database (run from cron on the VM).
#
#   deploy/backup.sh full     weekly
#   deploy/backup.sh diff     daily
#   deploy/backup.sh info     list backups and the WAL archive range
#   deploy/backup.sh check    verify archiving works end to end
#
# WAL is archived continuously by Postgres itself; these backups bound how
# much WAL a restore has to replay. Expired backups are removed by pgBackRest
# (PGBACKREST_REPO1_RETENTION_FULL in .env.backup).
set -eu
cd "$(dirname "$0")/.."
ENV_FILE=${GS_ENV_FILE:-.env.production}
compose() { docker compose --env-file "$ENV_FILE" -f compose.prod.yml "$@"; }
pgbr() { compose exec -T -u postgres postgres pgbackrest --stanza=gamesmith "$@"; }

case "${1:-}" in
  full | diff | incr) pgbr --type="$1" backup && pgbr info ;;
  info) pgbr info ;;
  check) pgbr check ;;
  init) pgbr stanza-create && pgbr check ;;
  *) echo "usage: $0 init|full|diff|incr|info|check" >&2; exit 2 ;;
esac
