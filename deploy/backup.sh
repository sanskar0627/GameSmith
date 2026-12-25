#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
ENV_FILE=${GS_ENV_FILE:-.env.production}
PROJECT=${GS_COMPOSE_PROJECT:-gamesmith}
FILES_DIR=${GS_FILES_BACKUP_DIR:-/var/backups/gamesmith}
FILES_KEEP_DAYS=${GS_FILES_KEEP_DAYS:-14}
compose() { docker compose --env-file "$ENV_FILE" -f compose.prod.yml "$@"; }
pgbr() { compose exec -T -u postgres postgres pgbackrest --stanza=gamesmith "$@"; }

project_volume() {
  docker volume ls -q --filter "label=com.docker.compose.project=$PROJECT" --filter "label=com.docker.compose.volume=$1" | head -n 1
}

backup_files() {
  stamp=$(date -u +%Y%m%dT%H%M%SZ)
  umask 077
  mkdir -p "$FILES_DIR"
  saved=0
  for name in snapshots builds; do
    volume=$(project_volume "$name")
    if [ -z "$volume" ]; then
      echo "[files] no $name volume in project $PROJECT, skipping"
      continue
    fi
    out="files-$stamp-$name.tar.gz"
    docker run --rm --network none -v "$volume":/data:ro -v "$FILES_DIR":/out alpine:3 tar -czf "/out/$out" -C /data .
    chmod 600 "$FILES_DIR/$out"
    echo "[files] $volume -> $FILES_DIR/$out ($(du -h "$FILES_DIR/$out" | cut -f1))"
    saved=$((saved + 1))
  done
  [ "$saved" -gt 0 ] || { echo "[files] nothing to back up" >&2; exit 1; }
  find "$FILES_DIR" -maxdepth 1 -type f -name 'files-*.tar.gz' -mtime +"$FILES_KEEP_DAYS" -delete
  if [ -n "${GS_FILES_REMOTE:-}" ]; then
    command -v rclone > /dev/null 2>&1 || { echo "[files] GS_FILES_REMOTE is set but rclone is not installed" >&2; exit 1; }
    rclone copy "$FILES_DIR" "$GS_FILES_REMOTE" --include "files-$stamp-*"
    echo "[files] copied to $GS_FILES_REMOTE"
  fi
}

case "${1:-}" in
  full | diff | incr) pgbr --type="$1" backup && pgbr info ;;
  info) pgbr info ;;
  check) pgbr check ;;
  init) pgbr stanza-create && pgbr check ;;
  files) backup_files ;;
  *) echo "usage: $0 init|full|diff|incr|info|check|files" >&2; exit 2 ;;
esac
