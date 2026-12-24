#!/bin/sh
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
