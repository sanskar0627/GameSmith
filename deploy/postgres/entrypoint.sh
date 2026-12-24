#!/bin/sh
set -e

if [ "$1" = "postgres" ] && [ -n "${PGBACKREST_REPO1_S3_BUCKET:-}" ] && [ "${GS_ARCHIVE:-on}" != "off" ]; then
  : "${PGBACKREST_STANZA:?Set PGBACKREST_STANZA (e.g. gamesmith)}"
  shift
  set -- postgres \
    -c wal_level=replica \
    -c archive_mode=on \
    -c "archive_command=pgbackrest --stanza=${PGBACKREST_STANZA} archive-push %p" \
    -c archive_timeout=60 \
    -c max_wal_senders=3 \
    "$@"
  echo "[gamesmith] WAL archiving to s3://${PGBACKREST_REPO1_S3_BUCKET} (stanza ${PGBACKREST_STANZA})"
fi

exec docker-entrypoint.sh "$@"
