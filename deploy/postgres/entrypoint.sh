#!/bin/sh
# Turns on WAL archiving to the pgBackRest repository when one is configured
# (PGBACKREST_REPO1_S3_BUCKET), then hands over to the official entrypoint.
# Without a repository, archiving stays off: a failing archive_command would
# make Postgres keep every WAL file until the disk fills.
# GS_ARCHIVE=off keeps it off anyway (restore drills read the repository but
# must never write a second timeline into it).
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
