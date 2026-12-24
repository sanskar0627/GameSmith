#!/usr/bin/env bash
# One-time (and safe to re-run) setup of GameSmith on the VM that already runs
# PokerLLM and M9M. Run as root on the VM from a copy of the repository files:
#
#   tar -c deploy/bootstrap.sh deploy/Caddyfile.gamesmith deploy/vm scripts/deploy.sh |
#     ssh root@<vm> 'rm -rf /root/gamesmith-setup && mkdir -p /root/gamesmith-setup && tar -x -C /root/gamesmith-setup'
#   ssh root@<vm> bash /root/gamesmith-setup/deploy/bootstrap.sh [options]
#
# Options:
#   --deploy-key "ssh-ed25519 AAAA..."  add GitHub's deploy key to authorized_keys,
#                                       pinned to /root/gamesmith/deploy.sh
#   --caddy                             add the GameSmith sites to the PokerLLM
#                                       Caddyfile and reload Caddy gracefully
#   --skip-gvisor                       do not install gVisor (sandboxes then
#                                       refuse to start in production)
#
# What it does, each step only if not done already:
#   1. Installs gVisor (runsc) and registers it with Docker, and turns on
#      live-restore. Both are applied with a configuration RELOAD (SIGHUP):
#      Docker is never restarted, so PokerLLM and M9M keep running.
#   2. Creates /root/gamesmith (settings .env with generated secrets, chmod 600,
#      backups, logs) and installs deploy.sh.
#   3. Writes the Caddy site blocks (and with --caddy wires them in).
#   4. Prints what is left: GitHub settings, DNS, Clerk.
# It never stops, restarts or edits another project's containers; at the end it
# checks that every non-GameSmith container is still the same one, still up.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
src="$(cd "$here/.." && pwd)"

dir="${GAMESMITH_DIR:-/root/gamesmith}"
daemon_json="${DOCKER_DAEMON_JSON:-/etc/docker/daemon.json}"
authorized_keys="${AUTHORIZED_KEYS:-/root/.ssh/authorized_keys}"
caddy_container="${CADDY_CONTAINER:-caddy}"
caddy_file="${CADDY_FILE:-/root/pokerllm/Caddyfile}"

deploy_key=""
wire_caddy=""
skip_gvisor=""
while [ $# -gt 0 ]; do
  case "$1" in
    --deploy-key) deploy_key="${2:?--deploy-key needs the public key}"; shift 2 ;;
    --caddy) wire_caddy=yes; shift ;;
    --skip-gvisor) skip_gvisor=yes; shift ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done

say() { printf '\n==> %s\n' "$1"; }
note() { printf '    %s\n' "$1"; }
die() { printf '\nStopped: %s\n' "$1" >&2; exit 1; }

[ "$(id -u)" = 0 ] || die "run this as root."
command -v docker >/dev/null || die "Docker is not installed."
docker compose version >/dev/null 2>&1 || die "the Docker Compose plugin is missing (apt-get install docker-compose-plugin)."
command -v python3 >/dev/null || die "python3 is needed to edit $daemon_json safely (apt-get install python3)."
command -v flock >/dev/null || die "flock is missing (apt-get install util-linux)."
for f in "$src/scripts/deploy.sh" "$src/deploy/Caddyfile.gamesmith"; do
  [ -f "$f" ] || die "$f is missing: copy deploy/ and scripts/deploy.sh together (see the top of this file)."
done

# Every other project's containers, to prove at the end that they were not touched.
others() {
  docker ps -a --format '{{.ID}}' | while read -r id; do
    docker inspect -f '{{.Id}} {{.Name}} {{.State.Status}} {{.State.StartedAt}} {{index .Config.Labels "com.docker.compose.project"}}' "$id"
  done | awk '$5 != "gamesmith"' | grep -v ' /gs-sbx-' | sort || true
}
before="$(others)"

say "Docker $(docker version --format '{{.Server.Version}}'), Compose $(docker compose version --short)"
note "$(free -h 2>/dev/null | awk '/^Mem:/ {print "RAM " $2 " total, " $7 " available"}')"
note "$(df -h /var/lib/docker 2>/dev/null | awk 'NR==2 {print "Disk for Docker: " $4 " free of " $2}')"

# --- 1. gVisor and live-restore ------------------------------------------------
if [ -z "$skip_gvisor" ] && ! command -v runsc >/dev/null; then
  say "Installing gVisor (runsc)"
  command -v apt-get >/dev/null || die "no apt-get: install runsc by hand (https://gvisor.dev/docs/user_guide/install/) or pass --skip-gvisor."
  apt-get update -qq
  apt-get install -y -qq ca-certificates curl gnupg >/dev/null
  curl -fsSL https://gvisor.dev/archive.key | gpg --dearmor --yes -o /usr/share/keyrings/gvisor-archive-keyring.gpg
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/gvisor-archive-keyring.gpg] https://storage.googleapis.com/gvisor/releases release main" \
    > /etc/apt/sources.list.d/gvisor.list
  apt-get update -qq
  apt-get install -y -qq runsc >/dev/null
fi
runsc_path="$(command -v runsc || true)"

say "Docker settings ($daemon_json)"
mkdir -p "$(dirname "$daemon_json")"
[ -f "$daemon_json" ] || echo '{}' > "$daemon_json"
cp -p "$daemon_json" "$daemon_json.before-gamesmith.$(date -u +%Y%m%d%H%M%S)"
# Only adds keys; every existing setting stays as it is. Prints "changed" or "same".
result="$(RUNSC="$runsc_path" python3 - "$daemon_json" <<'PY'
import json, os, sys
path = sys.argv[1]
with open(path) as f:
    text = f.read().strip() or "{}"
config = json.loads(text)
before = json.dumps(config, sort_keys=True)
runsc = os.environ.get("RUNSC")
if runsc:
    config.setdefault("runtimes", {}).setdefault("runsc", {"path": runsc})
# Keeps containers running while dockerd itself restarts (upgrades, crashes).
config["live-restore"] = True
if json.dumps(config, sort_keys=True) == before:
    print("same")
else:
    tmp = path + ".tmp"
    with open(tmp, "w") as f:
        json.dump(config, f, indent=2)
        f.write("\n")
    os.replace(tmp, path)
    print("changed")
PY
)"
if [ "$result" = "changed" ]; then
  if command -v dockerd >/dev/null && dockerd --validate --config-file "$daemon_json" >/dev/null 2>&1; then
    note "The new settings are valid."
  elif command -v dockerd >/dev/null && grep -q -- '--validate' <<< "$(dockerd --help 2>&1)"; then
    die "dockerd rejects the new $daemon_json; the previous one is saved next to it."
  fi
  # runtimes and live-restore are reloadable: a reload changes no running container.
  if [ -n "${DOCKERD_RELOAD:-}" ]; then
    sh -c "$DOCKERD_RELOAD"
  elif command -v systemctl >/dev/null && systemctl is-active --quiet docker; then
    systemctl reload docker
  else
    pkill -HUP -x dockerd
  fi
  sleep 2
  note "Docker reloaded its settings (not restarted)."
else
  note "Already set."
fi
if [ "$(docker info --format '{{.LiveRestoreEnabled}}')" = "true" ]; then
  note "live-restore: on"
else
  note "live-restore: OFF (Docker did not take the reload; check 'journalctl -u docker' for a flag that conflicts with daemon.json)"
fi
if [ -n "$runsc_path" ]; then
  if grep -q '"runsc"' <<< "$(docker info --format '{{json .Runtimes}}')"; then
    note "gVisor runtime: registered ($runsc_path)"
  else
    die "Docker did not pick up the runsc runtime. Check 'journalctl -u docker'."
  fi
fi
note "Each running game sandbox gets its own Docker network. Docker's default address"
note "pools allow about 30 networks in total, so keep SANDBOX_MAX_RUNNING at 20 or less."
note "(Raising it needs default-address-pools in $daemon_json and a Docker restart; with"
note "live-restore on, containers keep running through it. Not done automatically.)"

# --- 2. /root/gamesmith ----------------------------------------------------------
say "Settings in $dir"
install -d -m 700 "$dir" "$dir/backups" "$dir/logs"

edge="${EDGE_NETWORK:-}"
if [ -z "$edge" ]; then
  networks="$(docker inspect -f '{{range $name, $_ := .NetworkSettings.Networks}}{{println $name}}{{end}}' "$caddy_container" 2>/dev/null || true)"
  edge="$(awk 'NF {print; exit}' <<< "$networks")"
fi
[ -n "$edge" ] || die "could not find the Caddy container '$caddy_container' or its network. Set EDGE_NETWORK and CADDY_CONTAINER."
docker network inspect "$edge" >/dev/null 2>&1 || die "the network $edge does not exist."
note "Shared network with Caddy: $edge"

hex() { od -An -N"$1" -tx1 /dev/urandom | tr -d ' \n'; }
settings="$dir/.env"
umask 077
touch "$settings"
chmod 600 "$settings"
added=()
ensure() {
  grep -q "^$1=" "$settings" && return 0
  printf '%s=%s\n' "$1" "$2" >> "$settings"
  added+=("$1")
}
app_host="${GAMESMITH_APP_HOST:-$(sed -n 's/^GAMESMITH_APP_HOST=//p' "$settings" | tail -n1)}"
play_host="${GAMESMITH_PLAY_HOST:-$(sed -n 's/^GAMESMITH_PLAY_HOST=//p' "$settings" | tail -n1)}"
app_host="${app_host:-gamesmith.sanskarshukla.com}"
play_host="${play_host:-play-gamesmith.sanskarshukla.com}"
[ -s "$settings" ] || printf '# GameSmith on this VM. Read by %s/compose.yml (deploy.sh). Keep chmod 600.\n# Reference: deploy/vm/env.example in the repository.\n' "$dir" >> "$settings"
ensure GAMESMITH_APP_HOST "$app_host"
ensure GAMESMITH_PLAY_HOST "$play_host"
ensure NEXT_PUBLIC_APP_URL "https://$app_host"
ensure SANDBOX_PREVIEW_ORIGIN "https://$play_host"
ensure EDGE_NETWORK "$edge"
ensure POSTGRES_PASSWORD "$(hex 24)"
ensure REDIS_PASSWORD "$(hex 24)"
ensure SANDBOX_MANAGER_TOKEN "$(hex 32)"
ensure KEY_ENCRYPTION_KEYS "1:$(head -c 32 /dev/urandom | base64)"
ensure CLERK_SECRET_KEY ""
ensure NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY ""
ensure CLERK_WEBHOOK_SIGNING_SECRET ""
ensure NEXT_PUBLIC_CLERK_SIGN_IN_URL /sign-in
ensure NEXT_PUBLIC_CLERK_SIGN_UP_URL /sign-up
ensure NEXT_PUBLIC_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL /games
ensure NEXT_PUBLIC_CLERK_SIGN_UP_FALLBACK_REDIRECT_URL /games
ensure WORKER_DRAIN_SECONDS 300
ensure WORKER_STOP_GRACE 330s
ensure SANDBOX_MAX_RUNNING 6
if [ ${#added[@]} -gt 0 ]; then note "Added: ${added[*]}"; else note "All settings present (nothing overwritten)."; fi
note "Back up KEY_ENCRYPTION_KEYS from $settings in your password manager: without it saved API keys are lost."
empty() { [ -z "$(sed -n "s/^$1=//p" "$settings" | tail -n1)" ]; }
for name in CLERK_SECRET_KEY NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY; do
  empty "$name" && note "Still empty: $name (the app refuses to start without it)"
done
empty CLERK_WEBHOOK_SIGNING_SECRET && note "Still empty: CLERK_WEBHOOK_SIGNING_SECRET (needed for the Clerk webhook; the site runs without it)"

install -m 700 "$src/scripts/deploy.sh" "$dir/deploy.sh"
note "Installed $dir/deploy.sh"

# --- 3. Caddy ------------------------------------------------------------------
say "Caddy sites for $app_host and $play_host"
block="$dir/Caddyfile.gamesmith"
sed -e "s|{\$GAMESMITH_APP_HOST:[^}]*}|$app_host|" -e "s|{\$GAMESMITH_PLAY_HOST:[^}]*}|$play_host|" \
  "$src/deploy/Caddyfile.gamesmith" > "$block"
chmod 644 "$block"
note "Wrote $block"
begin_marker="# >>> gamesmith (written by /root/gamesmith-setup/deploy/bootstrap.sh; edit deploy/Caddyfile.gamesmith instead)"
end_marker="# <<< gamesmith"
if [ -n "$wire_caddy" ]; then
  [ -f "$caddy_file" ] || die "$caddy_file does not exist. Set CADDY_FILE."
  docker exec "$caddy_container" true 2>/dev/null || die "the Caddy container '$caddy_container' is not running."
  original="$dir/backups/Caddyfile.before-gamesmith.$(date -u +%Y%m%d%H%M%S)"
  cp -p "$caddy_file" "$original"
  next="$(mktemp)"
  python3 - "$caddy_file" "$block" "$begin_marker" "$end_marker" > "$next" <<'PY'
import sys
path, block, begin, end = sys.argv[1:5]
text = open(path).read()
lines = text.splitlines()
out, skipping = [], False
for line in lines:
    if line.startswith("# >>> gamesmith"):
        skipping = True
        continue
    if skipping and line.startswith(end):
        skipping = False
        continue
    if not skipping:
        out.append(line)
while out and out[-1].strip() == "":
    out.pop()
body = open(block).read().rstrip("\n")
sys.stdout.write("\n".join(out) + "\n\n" + begin + "\n" + body + "\n" + end + "\n")
PY
  if cmp -s "$next" "$caddy_file"; then
    note "The PokerLLM Caddyfile already has the current GameSmith sites."
  else
    # Write in place (same inode): the Caddyfile is bind-mounted as a single
    # file, and a replaced file would stay invisible inside the container.
    cat "$next" > "$caddy_file"
    if docker exec "$caddy_container" caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile > "$dir/logs/caddy-validate.log" 2>&1; then
      docker exec "$caddy_container" caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile > "$dir/logs/caddy-reload.log" 2>&1 || {
        cat "$original" > "$caddy_file"
        die "Caddy refused the reload ($dir/logs/caddy-reload.log). The Caddyfile is back as it was; Caddy kept its old config."
      }
      note "Added the sites to $caddy_file and reloaded Caddy (no restart). Previous copy: $original"
    else
      cat "$original" > "$caddy_file"
      die "the combined Caddyfile does not validate ($dir/logs/caddy-validate.log). It is back as it was; nothing was reloaded."
    fi
  fi
  rm -f "$next"
else
  note "Not wired in yet. Either re-run with --caddy, or by hand:"
  note "  { echo; cat $block; } >> $caddy_file     # append, keeps the single-file mount working"
  note "  docker exec $caddy_container caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile"
  note "(Do not use an editor that replaces the file, such as sed -i: Caddy would keep reading the old one.)"
fi

# --- 4. Deploy key -------------------------------------------------------------
say "Deploy key"
options='command="'"$dir"'/deploy.sh",no-pty,no-port-forwarding,no-agent-forwarding,no-X11-forwarding,no-user-rc'
if [ -n "$deploy_key" ]; then
  [[ "$deploy_key" =~ ^(ssh-ed25519|ecdsa-sha2-nistp256|ssh-rsa)\ [A-Za-z0-9+/=]+ ]] || die "--deploy-key does not look like an OpenSSH public key."
  key_body="$(awk '{print $2}' <<< "$deploy_key")"
  install -d -m 700 "$(dirname "$authorized_keys")"
  touch "$authorized_keys"
  chmod 600 "$authorized_keys"
  if grep -qF "$key_body" "$authorized_keys"; then
    grep -qF "command=\"$dir/deploy.sh\"" <<< "$(grep -F "$key_body" "$authorized_keys")" ||
      die "this key is already in $authorized_keys WITHOUT the deploy-only restriction. Remove that line and re-run."
    note "Already in $authorized_keys, pinned to $dir/deploy.sh."
  else
    printf '%s %s gamesmith-deploy\n' "$options" "$(awk '{print $1, $2}' <<< "$deploy_key")" >> "$authorized_keys"
    note "Added to $authorized_keys, pinned to $dir/deploy.sh."
  fi
else
  note "Make a key on your computer:  ssh-keygen -t ed25519 -N '' -C gamesmith-deploy -f gamesmith_deploy"
  note "then re-run with --deploy-key \"\$(cat gamesmith_deploy.pub)\", or add this line to $authorized_keys:"
  note "  $options ssh-ed25519 AAAA...(gamesmith_deploy.pub) gamesmith-deploy"
fi
public_host="${GAMESMITH_PUBLIC_HOST:-$( (hostname -I 2>/dev/null || true) | awk '{print $1}')}"
public_host="${public_host:-<server address>}"
note "GitHub variable DEPLOY_KNOWN_HOSTS (this server's host keys):"
for key in /etc/ssh/ssh_host_ed25519_key.pub /etc/ssh/ssh_host_ecdsa_key.pub /etc/ssh/ssh_host_rsa_key.pub; do
  [ -f "$key" ] && note "  $public_host $(awk '{print $1, $2}' "$key")"
done

# --- 5. Nothing else was touched ---------------------------------------------------
say "Other projects"
after="$(others)"
if [ "$before" = "$after" ]; then
  note "All $(grep -c . <<< "$before" || true) other containers are the same containers, in the same state, started at the same time."
else
  printf '    WARNING: other containers changed while this ran:\n' >&2
  diff <(echo "$before") <(echo "$after") >&2 || true
fi

say "Next"
note "1. DNS (Vercel, sanskarshukla.com): A records '${app_host%%.sanskarshukla.com}' and '${play_host%%.sanskarshukla.com}' -> this server."
note "2. Clerk production keys into $settings (see README 'Deployment')."
note "3. GitHub: secret DEPLOY_KEY, variables DEPLOY_HOST, DEPLOY_KNOWN_HOSTS, NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY."
note "4. Push to main (or run the workflow): the first deploy starts everything."
