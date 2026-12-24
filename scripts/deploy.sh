#!/usr/bin/env bash
# Releases one GameSmith commit on the VM. GitHub Actions runs it over SSH
# with a key that can run nothing else (deploy/bootstrap.sh installs it as
# /root/gamesmith/deploy.sh and prints the authorized_keys line):
#
#   printf '%s\n' "$GITHUB_TOKEN" | ssh root@vm <40-hex commit sha>
#   ssh root@vm check            prints "ready" once GameSmith is running
#
# The token on stdin (optional) lets the server download the images from
# GHCR; it is only ever kept in a temporary Docker config for the pulls.
#
# Order: download everything, back up the database, migrate, then swap. Each
# step that fails stops the release with the old version still serving:
# - The new app and worker start NEXT TO the old ones. Only when the new app
#   answers /api/health (database, Redis, sandbox manager) does the old one
#   stop, so a broken release never takes the site down and "rollback" is just
#   removing the new container. Migrations therefore have to work with the
#   old code too (add columns and tables; drop in a later release).
# - The old worker takes no new runs and lets running ones finish
#   (WORKER_DRAIN_SECONDS), then exits.
# - The sandbox manager (and its preview proxy) is recreated only when its
#   image changed, because stopping it snapshots and stops every running game
#   sandbox. A new sandbox template is just retagged: running sandboxes keep
#   theirs, new ones get the new one.
# - Postgres is recreated only when its image changed, after the backup.
#
# Nothing here touches containers, networks or images of other projects.
set -euo pipefail

dir="${GAMESMITH_DIR:-/root/gamesmith}"
repo="${GAMESMITH_REPO:-ghcr.io/sanskar0627/gamesmith}"
tries="${GAMESMITH_TRIES:-60}"
pg_tool="${GAMESMITH_PG_TOOL_IMAGE:-postgres:18-alpine}"
project=gamesmith
version="${SSH_ORIGINAL_COMMAND:-${1:-}}"

settings="$dir/.env"
backups="$dir/backups"
logs="$dir/logs"

running() { [ "$(docker container inspect -f '{{.State.Running}}' "$1" 2>/dev/null)" = "true" ]; }
service_containers() {
  docker ps -aq --filter "label=com.docker.compose.project=$project" --filter "label=com.docker.compose.service=$1"
}

[ -f "$settings" ] || { echo "The settings file $settings is missing. Run deploy/bootstrap.sh first." >&2; exit 1; }
if [ "$version" = "check" ]; then
  for c in $(service_containers gamesmith-app); do
    running "$c" && { echo "ready"; exit 0; }
  done
  exit 1
fi
[[ "$version" =~ ^[0-9a-f]{40}$ ]] || { echo "This key can only deploy GameSmith. Expected a full commit id." >&2; exit 2; }

umask 077
mkdir -p "$backups" "$logs"
exec 9> "$dir/.deploy.lock"
flock -w 1800 9 || { echo "Another deploy is still running." >&2; exit 1; }
# Keep going if the SSH connection drops: a half-done swap is worse than a finished one.
trap '' HUP PIPE INT TERM
log="$logs/last-deploy.log"
date -u > "$log"

say() {
  printf '==> %s\n' "$1" >> "$log"
  printf '==> %s\n' "$1" 2>/dev/null || true
}
stop() {
  say "Stopped: $1"
  exit 1
}
setting() { sed -n "s/^$1=//p" "$settings" | tail -n 1; }
remember() {
  if grep -q "^$1=" "$settings"; then
    sed -i "s#^$1=.*#$1=$2#" "$settings"
  else
    printf '%s=%s\n' "$1" "$2" >> "$settings"
  fi
}
image_id() { docker image inspect -f '{{.Id}}' "$1" 2>/dev/null || true; }
dc() { docker compose --project-name "$project" --project-directory "$dir" -f "$dir/compose.yml" --env-file "$settings" "$@"; }

token=""
IFS= read -r -t 10 token || true

edge="$(setting EDGE_NETWORK)"
edge="${edge:-pokerllm_default}"
docker network inspect "$edge" >/dev/null 2>&1 || stop "the shared network $edge does not exist. Is the PokerLLM Caddy running?"

app_image="$repo/app:$version"
worker_image="$repo/worker:$version"
manager_image="$repo/sandbox-manager:$version"
sandbox_image="$repo/sandbox:$version"
postgres_image="$repo/postgres:$version"
android_image="$repo/android-builder:$version"

# --- 1. Download -------------------------------------------------------------
say "Downloading $version"
login="$(mktemp -d)"
trap 'rm -rf "$login"' EXIT
if [ -n "$token" ]; then
  printf '%s' "$token" | DOCKER_CONFIG="$login" docker login "${repo%%/*}" -u github --password-stdin >> "$log" 2>&1 ||
    stop "GitHub did not let the server download the new version."
fi
fetch() {
  DOCKER_CONFIG="$login" docker pull -q "$1" >> "$log" 2>&1 && return 0
  # A rollback run by hand on the server may have no token: images still here are fine.
  [ -n "$(image_id "$1")" ] && { say "Using the copy of $1 already on the server"; return 0; }
  return 1
}
for image in "$app_image" "$worker_image" "$manager_image" "$sandbox_image" "$postgres_image"; do
  fetch "$image" || stop "$image could not be downloaded. Nothing was changed."
done
android=""
if [ -n "$(setting ANDROID_BUILDER_TOKEN)" ]; then
  if fetch "$android_image"; then android=yes; else say "No Android builder image for this version; leaving the builder as it is"; fi
fi
rm -rf "$login"

# Every release carries its compose file (and this script) in the worker image.
say "Reading the release's compose file"
docker run --rm --network none --entrypoint cat "$worker_image" /app/deploy/compose.yml > "$dir/compose.next.yml" 2>> "$log" ||
  stop "the worker image has no compose file. Nothing was changed."
APP_IMAGE="$app_image" WORKER_IMAGE="$worker_image" docker compose --project-name "$project" --project-directory "$dir" \
  -f "$dir/compose.next.yml" --env-file "$settings" config -q >> "$log" 2>&1 ||
  stop "the release's compose file does not work with $settings (see $log). Nothing was changed."
if docker run --rm --network none --entrypoint cat "$worker_image" /app/deploy/deploy.sh 2> /dev/null | cmp -s - "$0"; then :; else
  say "Note: this release carries a different deploy.sh than $0. Install the release's copy by running deploy/bootstrap.sh again."
fi

previous_app="$(setting APP_IMAGE)"
previous_worker="$(setting WORKER_IMAGE)"
first=""
[ -n "$previous_app" ] || first=yes
# Compose needs both names for every command; until the swap they are the live ones.
export APP_IMAGE="${previous_app:-$app_image}" WORKER_IMAGE="${previous_worker:-$worker_image}"
export APP_VERSION="${previous_app##*:}"

[ -f "$dir/compose.yml" ] && cp "$dir/compose.yml" "$dir/compose.previous.yml"
mv "$dir/compose.next.yml" "$dir/compose.yml"

# Local stable tags for images that change rarely. Returns 0 when the content changed.
changed=()
adopt() {
  local pulled="$1" local_tag="$2" new old
  new="$(image_id "$pulled")"
  old="$(image_id "$local_tag")"
  [ "$new" = "$old" ] && return 1
  [ -n "$old" ] && docker tag "$local_tag" "${local_tag%:*}:previous"
  docker tag "$pulled" "$local_tag"
  changed+=("$local_tag")
  return 0
}
undo_tags() {
  local local_tag
  for local_tag in "${changed[@]}"; do
    if [ -n "$(image_id "${local_tag%:*}:previous")" ]; then
      docker tag "${local_tag%:*}:previous" "$local_tag"
    fi
  done
}
put_back_compose() { [ -f "$dir/compose.previous.yml" ] && cp "$dir/compose.previous.yml" "$dir/compose.yml"; return 0; }
give_up() {
  undo_tags
  put_back_compose
  stop "$1"
}

postgres_changed=""
adopt "$postgres_image" gamesmith-postgres:live && postgres_changed=yes

# --- 2. Database: start, back up, migrate --------------------------------------
if ! running gamesmith-postgres || ! running gamesmith-redis; then
  say "Starting Postgres and Redis"
  dc up -d --no-deps --wait gamesmith-postgres gamesmith-redis >> "$log" 2>&1 ||
    give_up "Postgres or Redis did not start (see $log)."
  postgres_changed=""
fi

POSTGRES_PASSWORD="$(setting POSTGRES_PASSWORD)"
export PGPASSWORD="$POSTGRES_PASSWORD"
psql_value() { docker exec gamesmith-postgres psql -U gamesmith -d gamesmith -tAc "$1" 2>> "$log"; }
if [ "$(psql_value "select to_regclass('public.users') is not null")" = "t" ]; then
  say "Backing up the database"
  backup="$backups/gamesmith-$(date -u +%Y%m%d-%H%M%S)-${version:0:12}.dump"
  docker run --rm --network "${project}_data" -e PGPASSWORD "$pg_tool" \
    pg_dump --host gamesmith-postgres --username gamesmith --dbname gamesmith --format=custom --no-owner > "$backup" 2>> "$log" ||
    give_up "the backup failed. Nothing was changed."
  listing="$(docker run --rm -i "$pg_tool" pg_restore --list < "$backup" 2>> "$log")" ||
    give_up "the backup cannot be read. Nothing was changed."
  for table in users games agent_runs; do
    grep -q "TABLE DATA public $table " <<< "$listing" || give_up "the backup has no $table table. Nothing was changed."
  done
  say "Backup: $backup ($(du -h "$backup" | cut -f1))"
else
  say "The database is empty: nothing to back up yet"
fi

if [ -n "$postgres_changed" ]; then
  say "Restarting Postgres on its new image"
  dc up -d --no-deps --wait --force-recreate gamesmith-postgres >> "$log" 2>&1 || {
    undo_tags
    dc up -d --no-deps --wait --force-recreate gamesmith-postgres >> "$log" 2>&1 || true
    put_back_compose
    stop "Postgres did not start on its new image; it is back on the old one."
  }
fi
# Applies compose changes to Redis (normally nothing to do).
dc up -d --no-deps --wait gamesmith-redis >> "$log" 2>&1 || give_up "Redis is not healthy (see $log)."

say "Updating the database structure"
WORKER_IMAGE="$worker_image" dc --profile tools run --rm --no-deps gamesmith-migrate >> "$log" 2>&1 < /dev/null ||
  give_up "the database structure could not be updated. The old version is still running."

# --- 3. Sandboxes --------------------------------------------------------------

adopt "$sandbox_image" gamesmith-sandbox:latest && say "New sandbox template: games started from now on use it"

manager_new=""
adopt "$manager_image" gamesmith-sandbox-manager:live && manager_new=yes
manager_back() {
  docker logs --tail 100 gamesmith-manager >> "$log" 2>&1 || true
  undo_tags
  dc up -d --no-deps --wait --force-recreate gamesmith-manager >> "$log" 2>&1 || true
  dc up -d --no-deps --force-recreate gamesmith-preview >> "$log" 2>&1 || true
  put_back_compose
  stop "$1"
}
if [ -n "$manager_new" ] || ! running gamesmith-manager; then
  if [ -n "$manager_new" ] && running gamesmith-manager; then
    say "New sandbox manager: running games are saved and stopped while it restarts"
  fi
  dc up -d --no-deps --wait --force-recreate gamesmith-manager >> "$log" 2>&1 ||
    manager_back "the sandbox manager did not start; the old one is back. The old app is still running."
else
  # Applies compose changes, if any (a changed manager config recreates it).
  dc up -d --no-deps --wait gamesmith-manager >> "$log" 2>&1 ||
    manager_back "the sandbox manager is not healthy (see $log). The old app is still running."
fi
if [ -n "$manager_new" ] || ! running gamesmith-preview; then
  dc up -d --no-deps --force-recreate gamesmith-preview >> "$log" 2>&1 ||
    manager_back "the preview proxy did not start (see $log). The old app is still running."
else
  dc up -d --no-deps gamesmith-preview >> "$log" 2>&1 ||
    manager_back "the preview proxy did not start (see $log). The old app is still running."
fi
# A recreated preview proxy has lost the private networks of running sandboxes.
for network in $(docker network ls -q --filter label=dev.gamesmith.sandbox); do
  docker network connect "$network" gamesmith-preview >/dev/null 2>&1 || true
done

# --- 4. App and worker: new next to old, then retire the old -------------------
answers() {
  local container="$1" script="$2" i
  for ((i = 0; i < tries; i++)); do
    running "$container" || return 1
    if docker exec "$container" node -e "$script" < /dev/null > /dev/null 2>&1; then return 0; fi
    sleep 2
  done
  return 1
}
app_ok="fetch('http://127.0.0.1:3000/api/health',{signal:AbortSignal.timeout(5000)}).then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
worker_ok="const s=require('fs').statSync(process.env.WORKER_HEARTBEAT_FILE);process.exit(Date.now()-s.mtimeMs<30000?0:1)"

# Starts one more replica of a service on the new image; prints its id.
add_replica() {
  local service="$1" variable="$2" image="$3" before after id
  before="$(service_containers "$service")"
  env "$variable=$image" APP_VERSION="$version" docker compose --project-name "$project" --project-directory "$dir" -f "$dir/compose.yml" \
    --env-file "$settings" up -d --no-deps --no-recreate --scale "$service=$(($(wc -w <<< "$before") + 1))" "$service" >> "$log" 2>&1 || return 1
  after="$(service_containers "$service")"
  for id in $after; do
    grep -qw "$id" <<< "$before" || { echo "$id"; return 0; }
  done
  return 1
}
# Removes the replicas this release added (keeping their logs) and puts the rest back.
failed() {
  local name="$1" id
  local saved="$logs/failed-$name-${version:0:12}.log"
  : > "$saved"
  for id in $(service_containers gamesmith-app) $(service_containers gamesmith-worker); do
    grep -qw "$id" <<< "$old_apps $old_workers" && continue
    printf '=== %s\n' "$(docker inspect -f '{{.Name}}' "$id" 2>/dev/null)" >> "$saved"
    docker logs --tail 300 "$id" >> "$saved" 2>&1 || true
    docker rm -f "$id" >/dev/null 2>&1 || true
  done
  undo_tags
  if [ -n "$manager_new" ]; then
    dc up -d --no-deps --wait --force-recreate gamesmith-manager >> "$log" 2>&1 || true
    dc up -d --no-deps --force-recreate gamesmith-preview >> "$log" 2>&1 || true
  fi
  put_back_compose
  stop "the new $name did not become healthy; the old version is still serving. Its log: $saved"
}

old_apps="$(service_containers gamesmith-app)"
old_workers="$(service_containers gamesmith-worker)"
say "Starting the new app next to the old one"
new_app="$(add_replica gamesmith-app APP_IMAGE "$app_image")" || failed app
answers "$new_app" "$app_ok" || failed app
say "Starting the new worker next to the old one"
new_worker="$(add_replica gamesmith-worker WORKER_IMAGE "$worker_image")" || failed worker
answers "$new_worker" "$worker_ok" || failed worker

# Both new ones are healthy: this is the point of no return.
remember APP_IMAGE "$app_image"
remember WORKER_IMAGE "$worker_image"
remember APP_VERSION "$version"
export APP_IMAGE="$app_image" WORKER_IMAGE="$worker_image" APP_VERSION="$version"
for c in $old_apps; do
  docker stop -t 30 "$c" >/dev/null 2>&1 || true
  docker rm "$c" >/dev/null 2>&1 || true
done
say "The new version is serving"
drain="$(setting WORKER_DRAIN_SECONDS)"
drain="${drain:-300}"
for c in $old_workers; do
  say "Letting the old worker finish its runs (up to ${drain}s)"
  docker stop -t "$((drain + 30))" "$c" >/dev/null 2>&1 || true
  docker rm "$c" >/dev/null 2>&1 || true
done

if [ -n "$android" ]; then
  if adopt "$android_image" gamesmith-android-builder:live || ! running gamesmith-android-builder; then
    say "Starting the Android builder"
    COMPOSE_PROFILES=android dc up -d --no-deps --force-recreate gamesmith-android-builder >> "$log" 2>&1 ||
      say "The Android builder did not start (see $log). The site is fine; store builds wait for it."
  fi
fi

# --- 5. Tidy up ----------------------------------------------------------------
keep=("$version" "${previous_app##*:}" "${previous_worker##*:}")
docker images --format '{{.Repository}}:{{.Tag}}' | grep "^$repo/" | while read -r image; do
  case " ${keep[*]} " in *" ${image##*:} "*) ;; *) docker rmi "$image" >/dev/null 2>&1 || true ;; esac
done
find "$backups" -name 'gamesmith-*.dump' | sort -r | tail -n +11 | xargs -r rm -f
rm -f "$dir/compose.previous.yml"
[ -n "$first" ] && say "First release: GameSmith is set up"
say "Live: $version"
