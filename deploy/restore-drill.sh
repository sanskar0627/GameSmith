#!/bin/sh
# DRILL_DOCKER_ARGS (extra `docker run` flags, e.g. a CA mount) is split on purpose.
# shellcheck disable=SC2086
# Restore drill: proves the backups can actually be restored, without touching
# production. Restores the latest backup plus all archived WAL into a
# throwaway Postgres container, then compares row counts with the live
# database. Run monthly, and after any change to backups.
#
#   deploy/restore-drill.sh                 latest state
#   deploy/restore-drill.sh "2026-12-24 18:00:00+00"   point in time
#
# Before restoring, it records live row counts and forces the current WAL
# segment into the archive (pgbackrest check). The restored copy must hold at
# least those rows and no more than the live database holds afterwards; exit
# code 0 only then. (A table that had rows deleted during the drill can fail
# the check spuriously: rerun.)
set -eu
cd "$(dirname "$0")/.."
ENV_FILE=${GS_ENV_FILE:-.env.production}
BACKUP_ENV=${GS_BACKUP_ENV_FILE:-.env.backup}
PROJECT=${COMPOSE_PROJECT_NAME:-gamesmith}
compose() { docker compose --env-file "$ENV_FILE" -f compose.prod.yml "$@"; }
IMAGE=$(compose config --images postgres | head -1)
NAME="${PROJECT}-restore-drill-$$"
VOLUME="${NAME}-data"
TARGET=${1:-}

# shellcheck disable=SC2329 # called by the trap
cleanup() { docker rm -f "$NAME" >/dev/null 2>&1 || true; docker volume rm "$VOLUME" >/dev/null 2>&1 || true; }
trap cleanup EXIT

COUNT_SQL="select string_agg(format('%s=%s', relname, n), ' ' order by relname) from (select c.relname, (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from %I.%I', n.nspname, c.relname), false, true, '')))[1]::text::bigint as n from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r') t"
live() { compose exec -T postgres psql -U gamesmith -d gamesmith -Atc "$COUNT_SQL"; }

before=$(live)
echo "[drill] archiving the current WAL segment"
compose exec -T -u postgres postgres pgbackrest --stanza=gamesmith check

started=$(date +%s)
echo "[drill] restoring into $NAME ($IMAGE)"
# Same image, same repository settings; GS_ARCHIVE=off so the restored copy
# never archives into the production repository.
run() {
  docker run --rm --env-file "$BACKUP_ENV" -e GS_ARCHIVE=off \
    -e PGBACKREST_STANZA=gamesmith -e PGBACKREST_PG1_PATH=/var/lib/postgresql/18/docker -e PGBACKREST_PG1_USER=gamesmith \
    -e PGBACKREST_REPO1_TYPE=s3 -e PGBACKREST_REPO1_S3_URI_STYLE=path \
    --network "${PROJECT}_egress" ${DRILL_DOCKER_ARGS:-} \
    -v "$VOLUME:/var/lib/postgresql" "$@"
}
docker volume create "$VOLUME" >/dev/null
run --user root --entrypoint sh "$IMAGE" -c 'install -d -o postgres -g postgres -m 0700 /var/lib/postgresql/18/docker'
if [ -n "$TARGET" ]; then
  run --user postgres --entrypoint pgbackrest "$IMAGE" restore --type=time "--target=$TARGET" --target-action=promote
else
  run --user postgres --entrypoint pgbackrest "$IMAGE" restore --type=default
fi
restored=$(date +%s)

docker run -d --name "$NAME" --env-file "$BACKUP_ENV" -e GS_ARCHIVE=off \
  -e PGBACKREST_STANZA=gamesmith -e PGBACKREST_PG1_PATH=/var/lib/postgresql/18/docker -e PGBACKREST_PG1_USER=gamesmith \
  -e PGBACKREST_REPO1_TYPE=s3 -e PGBACKREST_REPO1_S3_URI_STYLE=path \
  -e POSTGRES_PASSWORD=unused --network "${PROJECT}_egress" ${DRILL_DOCKER_ARGS:-} \
  -v "$VOLUME:/var/lib/postgresql" "$IMAGE" >/dev/null
# Recovery replays WAL from the repository, then promotes.
i=0
until docker exec "$NAME" psql -U gamesmith -d gamesmith -Atc "select not pg_is_in_recovery()" 2>/dev/null | grep -q t; do
  i=$((i + 1)); [ $i -gt 300 ] && { docker logs --tail 50 "$NAME"; echo "[drill] FAILED: recovery did not finish"; exit 1; }
  sleep 1
done
ready=$(date +%s)

restored_counts=$(docker exec "$NAME" psql -U gamesmith -d gamesmith -Atc "$COUNT_SQL")
after=$(live)

echo "[drill] restore $((restored - started)) s, recovery $((ready - restored)) s, total $((ready - started)) s"
count() { echo " $1 " | sed -n "s/.* $2=\([0-9]*\) .*/\1/p"; }
status=0
for pair in $after; do
  table=${pair%%=*}
  low=$(count "$before" "$table"); high=${pair#*=}; got=$(count "$restored_counts" "$table")
  if [ -z "$got" ]; then echo "[drill] MISSING table $table"; status=1
  elif [ -n "$TARGET" ]; then echo "[drill] $table=$got (point in time; live now $high)"
  elif [ "$got" -lt "${low:-0}" ] || [ "$got" -gt "$high" ]; then echo "[drill] MISMATCH $table restored=$got expected ${low:-0}..$high"; status=1
  else echo "[drill] ok $table=$got"
  fi
done
[ $status -eq 0 ] && echo "[drill] PASSED" || echo "[drill] FAILED"
exit $status
