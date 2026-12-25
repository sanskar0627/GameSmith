# Deploying GameSmith (one VM, Docker Compose)

From a fresh Ubuntu VM to a live site, plus backups, upgrades and rollback.
Everything runs from `compose.prod.yml` in the repository root.

> **The live site does not use this file.** It runs on the shared VM next to
> PokerLLM and M9M, behind their Caddy, released by GitHub Actions:
> see README "Deployment" (`deploy/vm/compose.yml`, `deploy/bootstrap.sh`,
> `scripts/deploy.sh`). This runbook is for a VM of GameSmith's own.

Steps marked **[your account]** need something only the owner can create:
a VM, a domain, a Clerk production instance, a Cloudflare R2 bucket, and
optionally Polar, Sentry and AI provider keys. Nothing else needs an account.

```
                 internet
                    │  80/443 (TCP + UDP for HTTP/3)
                 ┌──▼───┐   automatic HTTPS (Let's Encrypt)
                 │caddy │   app domain ─────────► app:3000 (Next.js)
                 └──┬───┘   preview domain ─────► sandbox-proxy:4101
   edge ────────────┼──────────────────────────────────────────────
                 app ─────┐            sandbox-proxy ── joins each sandbox's
   backend ──────────┼────┼── worker ── sandbox-manager    private network
                     │    │               │ docker.sock
   data (internal) ──┴────┴── postgres, redis, migrate (one-shot)
   egress ──────────────────── postgres ──► R2 (WAL archive, backups)
                                          gs-sbx-<game> (gVisor, no network)
```

| Service | Image | Notes |
|---|---|---|
| `caddy` | `caddy:2-alpine` | The only published ports. TLS, HTTP/3, compression (not for SSE), HSTS |
| `app` | `Dockerfile` target `app` | Next.js standalone server, non-root, read-only root filesystem |
| `worker` | `Dockerfile` target `worker` | Agent runs (BullMQ). One bundled file, no `node_modules`. Also runs migrations |
| `migrate` | same as worker | Applies pending migrations, then exits; app and worker wait for it |
| `postgres` | `deploy/postgres` | Postgres 18 + pgBackRest (WAL archiving to R2) |
| `redis` | `redis:7-alpine` | Queue, live run events, rate limits. `noeviction`, AOF on |
| `sandbox-manager` | `sandbox/manager` | Only container with the Docker socket. Not reachable from the internet or from sandboxes |
| `sandbox-proxy` | `sandbox/manager` | Serves previews and Vite HMR (WebSockets) |

---

## 1. The VM **[your account]**

- Ubuntu 24.04 LTS (or Debian 12+), x86-64, with a public IPv4 (and IPv6 if you have it).
- Size: the app, worker, Postgres and Redis need about 3 GB together; each
  **running** game sandbox may use up to 1 GB RAM and 1 CPU (idle ones stop
  after 15 minutes). Start with 4 vCPU / 16 GB / 100 GB SSD and set
  `SANDBOX_MAX_RUNNING` to roughly `(RAM GB - 4)`.
- Only SSH key login. Create a sudo user, disable password and root SSH login.

## 2. Docker and gVisor

```bash
# Docker Engine from Docker's apt repository (https://docs.docker.com/engine/install/ubuntu/)
sudo apt-get update && sudo apt-get install -y ca-certificates curl gnupg
sudo install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg | sudo gpg --dearmor -o /etc/apt/keyrings/docker.gpg
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" \
  | sudo tee /etc/apt/sources.list.d/docker.list >/dev/null
sudo apt-get update && sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo usermod -aG docker "$USER"   # log out and back in

# gVisor (https://gvisor.dev/docs/user_guide/install/): game code runs on
# gVisor's user-space kernel, not the host kernel.
curl -fsSL https://gvisor.dev/archive.key | sudo gpg --dearmor -o /usr/share/keyrings/gvisor-archive-keyring.gpg
echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/gvisor-archive-keyring.gpg] https://storage.googleapis.com/gvisor/releases release main" \
  | sudo tee /etc/apt/sources.list.d/gvisor.list >/dev/null
sudo apt-get update && sudo apt-get install -y runsc
```

`/etc/docker/daemon.json` (one file; merge if it exists):

```json
{
  "runtimes": { "runsc": { "path": "/usr/bin/runsc" } },
  "default-address-pools": [{ "base": "10.200.0.0/16", "size": 24 }],
  "log-driver": "json-file",
  "log-opts": { "max-size": "20m", "max-file": "5" },
  "live-restore": true
}
```

- `runtimes.runsc`: what `sudo runsc install` would add.
- `default-address-pools`: each sandbox gets its own network; Docker's default pools allow only about 30.
- `live-restore`: containers (and game sandboxes) keep running while the Docker daemon restarts for an upgrade.

```bash
sudo systemctl restart docker
docker run --rm --runtime=runsc hello-world     # must print "Hello from Docker!"
```

## 3. Firewall

Only SSH, HTTP and HTTPS are open. Postgres, Redis and the sandbox manager
publish no ports at all (Docker-published ports bypass ufw, which is why the
compose file publishes only Caddy's).

```bash
sudo ufw default deny incoming && sudo ufw default allow outgoing
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp && sudo ufw allow 443/tcp && sudo ufw allow 443/udp
sudo ufw enable
```

Also install unattended security upgrades: `sudo apt-get install -y unattended-upgrades`.

## 4. DNS **[your account]**

Two names, on **two different registrable domains** (production refuses a
preview origin that could share cookies with the app):

| Record | Points to |
|---|---|
| `gamesmith.app` (A/AAAA) | VM IP |
| `preview.gsbox.dev` (A/AAAA) | VM IP |

With Cloudflare DNS, keep both **DNS only** (grey cloud) so Caddy gets
certificates and sees real client IPs. If you proxy through Cloudflare later,
add its IP ranges to Caddy's `trusted_proxies` (global `servers` option) so
rate limits keep seeing real client IPs.

## 5. Clerk production instance **[your account]**

1. Clerk dashboard: create the **production** instance for your app domain and
   add the DNS records Clerk lists (its Frontend API lives on `clerk.<your domain>`).
2. Enable Email + password, Google and GitHub (production needs your own
   OAuth client IDs for each).
3. Webhooks: endpoint `https://<app domain>/api/webhooks/clerk`, events
   `user.created`, `user.updated`, `user.deleted`; copy the signing secret.
4. Copy `pk_live_...` and `sk_live_...`. Production refuses `sk_test_` keys
   unless `CLERK_ALLOW_DEVELOPMENT_KEYS=true` (staging only).

The app's Content-Security-Policy allows Clerk's Frontend API host, which it
reads from the publishable key **at image build time**.

## 6. Configuration

```bash
git clone https://github.com/<owner>/GameSmith.git /srv/gamesmith && cd /srv/gamesmith
cp deploy/production.env.example .env.production && chmod 600 .env.production
$EDITOR .env.production     # every value; the file says how to generate each secret
```

The app and worker refuse to start in production with missing or insecure
settings, and print every problem at once, for example:

```
Invalid server environment:
  - NEXT_PUBLIC_APP_URL: must be an https:// URL in production (got http://gamesmith.app)
  - SANDBOX_MANAGER_TOKEN: must be at least 32 characters (openssl rand -hex 32)
  - SANDBOX_PREVIEW_ORIGIN: must not be a subdomain of the app (play.gamesmith.app is under gamesmith.app); use a sibling like play-gamesmith.<domain> or another domain
```

Checked: `DATABASE_URL`, `REDIS_URL`, `KEY_ENCRYPTION_KEYS` (and never the
public development key), Clerk keys (present, same instance, live unless
allowed), `NEXT_PUBLIC_APP_URL` and `SANDBOX_PREVIEW_ORIGIN` (https; a different
host that is not under the app's host; a sibling on the same site, such as
play-gamesmith.example.com next to gamesmith.example.com, starts with a
warning, because only a separate domain also isolates games from every other
site on that domain), the sandbox manager URL and token (32+ characters), Redis-backed
rate limits and queue.

**Back up `KEY_ENCRYPTION_KEYS` and the backup cipher passphrase in a password
manager.** Losing the first makes saved user API keys unreadable; losing the
second makes the backups useless.

## 7. Build and start

```bash
# Game sandbox image and the manager (the manager starts one sandbox per game).
docker compose --env-file .env.production -f compose.yml --profile build --profile sandbox build sandbox-image sandbox-manager
# App, worker and Postgres images (the app bakes in its public settings).
docker compose --env-file .env.production -f compose.prod.yml build
# Start everything. Migrations run first (service `migrate`); --wait returns
# once every healthcheck is green.
docker compose --env-file .env.production -f compose.prod.yml up -d --wait
```

(Or skip building on the VM: CI pushes images to GHCR once the repository
variables `NEXT_PUBLIC_APP_URL`, `SANDBOX_PREVIEW_ORIGIN` and
`NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` are set; put their tags in `APP_IMAGE`,
`WORKER_IMAGE`, ... and `docker compose pull`.)

Check:

```bash
curl -s https://gamesmith.app/api/health        # {"status":"ok","checks":{"db":...,"redis":...,"sandbox":...}}
curl -s https://gamesmith.app/api/health/live   # process up
docker compose --env-file .env.production -f compose.prod.yml ps
docker compose --env-file .env.production -f compose.prod.yml logs -f app worker
```

Then in a browser: sign up, create a game, watch the preview load from the
preview domain, edit a file and see it hot-reload, download the game.

### Health endpoints

| Path | Meaning | Use |
|---|---|---|
| `/api/health/live` | The Node process answers. Touches no dependency | Container healthcheck |
| `/api/health` | Postgres, Redis and the sandbox manager each answer within 1.5 s. 200 or 503, with per-check status and timing, never error details. Cached 2 s per instance | Uptime monitor, deploy checks |

## 8. Monitoring **[your account for Sentry / uptime service]**

- Uptime monitor (any service) on `https://<app domain>/api/health`, every minute, alert on non-200.
- Errors: set `SENTRY_DSN` to send server errors (rendering, route handlers,
  server actions, worker runs) to Sentry. Without it each error is still one
  JSON log line. Request headers, cookies, bodies and query strings are never sent.
- Disk: alert at 80% (`df -h /var/lib/docker`). Game workspaces and
  snapshots live on the VM disk.
- Logs: `docker compose ... logs --since 1h app worker caddy`. Rotated at 5 x 20 MB per container.

## 9. Backups (pgBackRest to Cloudflare R2) **[your account]**

Postgres archives every WAL segment to R2 as it fills (and at least once a
minute when there is activity), encrypted client-side. Full and differential
backups bound how much WAL a restore replays. Recovery point: about one
minute. Restore: any point in time inside the retention window.

1. Cloudflare: create an R2 bucket (e.g. `gamesmith-backups`) and an R2 API
   token with Object Read & Write on that bucket only.
2. `cp deploy/backup.env.example .env.backup && chmod 600 .env.backup`, fill it in.
3. Restart Postgres so it starts archiving, then create the repository:
   ```bash
   docker compose --env-file .env.production -f compose.prod.yml up -d postgres
   deploy/backup.sh init      # stanza-create + check (forces one WAL segment through)
   deploy/backup.sh full      # first full backup
   ```
4. Schedule (crontab of the deploy user):
   ```cron
   15 3 * * 0   cd /srv/gamesmith && deploy/backup.sh full >> /var/log/gamesmith-backup.log 2>&1
   15 3 * * 1-6 cd /srv/gamesmith && deploy/backup.sh diff >> /var/log/gamesmith-backup.log 2>&1
   45 4 1 * *   cd /srv/gamesmith && deploy/restore-drill.sh >> /var/log/gamesmith-drill.log 2>&1
   ```
5. `deploy/backup.sh info` lists backups and the archived WAL range.
6. Game files (sandbox snapshots and published builds) are Docker volumes, not
   in Postgres. `deploy/backup.sh files` writes one tarball per volume to
   `/var/backups/gamesmith` (keeps 14 days; `GS_FILES_BACKUP_DIR`,
   `GS_FILES_KEEP_DAYS`), and copies them off the VM when `GS_FILES_REMOTE`
   names an rclone remote (use an rclone `crypt` remote over R2 so the bucket
   only sees ciphertext). Add it to cron after the database backup:
   ```
   45 3 * * * cd /srv/gamesmith && GS_FILES_REMOTE=r2crypt:gamesmith-files deploy/backup.sh files >> /var/log/gamesmith-backup.log 2>&1
   ```

### Restore drill (monthly, and after any backup change)

```bash
deploy/restore-drill.sh                            # latest state
deploy/restore-drill.sh "2026-12-24 18:00:00+00"   # a point in time
```

It forces the current WAL segment into the archive, restores the latest
backup plus all WAL into a throwaway container (never archiving from it),
waits for recovery to finish, and compares the row count of every table with
the live database. Exit code 0 means the restore works. It touches nothing in
production.

### Disaster recovery (the VM or the disk is gone)

1. New VM: sections 1 to 7, but **do not** start the stack yet. Use the same
   `.env.production` and `.env.backup` (from your password manager).
2. Restore into the empty data volume, then start:
   ```bash
   C="docker compose --env-file .env.production -f compose.prod.yml"
   $C create postgres
   docker run --rm --env-file .env.backup \
     -e PGBACKREST_STANZA=gamesmith -e PGBACKREST_PG1_PATH=/var/lib/postgresql/18/docker \
     -e PGBACKREST_REPO1_TYPE=s3 -e PGBACKREST_REPO1_S3_URI_STYLE=path \
     -v gamesmith_pgdata:/var/lib/postgresql --user root --entrypoint sh "$($C config --images postgres | head -1)" \
     -c 'install -d -o postgres -g postgres -m 0700 /var/lib/postgresql/18/docker && su postgres -c "pgbackrest restore"'
   $C up -d --wait     # Postgres replays WAL from R2, promotes, then everything starts
   ```
   Add `--type=time "--target=<timestamp>" --target-action=promote` to the
   restore for a point in time (for example just before a bad deploy).
3. Game files: copy the newest `files-*-snapshots.tar.gz` and
   `files-*-builds.tar.gz` back from the rclone remote, then unpack each into
   its (stopped) volume, for example
   `docker run --rm -v gamesmith_snapshots:/data -v /var/backups/gamesmith:/in:ro alpine:3 tar -xzf /in/files-<stamp>-snapshots.tar.gz -C /data`.
   Without a files backup, a game whose snapshot is gone restarts from the
   last state the agent can rebuild.
4. Once healthy, take a new full backup: `deploy/backup.sh full`.

## 10. Upgrades

```bash
cd /srv/gamesmith
git fetch && git checkout <new tag or commit>
deploy/backup.sh diff                                  # a fresh restore point first
C="docker compose --env-file .env.production -f compose.prod.yml"
APP_VERSION=$(git rev-parse --short HEAD) $C build     # or set the new image tags
APP_VERSION=$(git rev-parse --short HEAD) $C up -d --wait
curl -fsS https://gamesmith.app/api/health
```

- `migrate` runs before the new app and worker start. Migrations are
  additive by policy, so the previous release keeps working against the new
  schema for a rollback.
- The app restarts in about 2 seconds; Caddy holds and retries requests to it
  for up to 15 seconds, so a restart shows as a short pause, not errors
  (measured: 60/60 requests succeeded during an app restart).
- The worker gets 90 seconds to stop: running agents are cancelled, save
  their work and settle sparks. Runs that were mid-flight end as "stopped"
  and can be resumed by the player.
- Sandboxes keep running across app and worker restarts. Restarting the
  manager snapshots and stops them (players' next action starts them again).

### Rollback

```bash
git checkout <previous tag>
APP_IMAGE=gamesmith-app:<previous> WORKER_IMAGE=gamesmith-worker:<previous> \
  docker compose --env-file .env.production -f compose.prod.yml up -d --wait
```

Keep the previous images: tag each build (`docker tag gamesmith-app:latest
gamesmith-app:$(git rev-parse --short HEAD)`) or use CI's GHCR tags. If a
release corrupted data, restore to a point in time before it (section 9).

## 11. Secret rotation

- `KEY_ENCRYPTION_KEYS`: prepend a new version (`2:<new>,1:<old>`), restart
  app and worker. Rows are re-encrypted as they are used; keep the old entry
  until none use it.
- `SANDBOX_MANAGER_TOKEN`, `REDIS_PASSWORD`: change in `.env.production`, `up -d`.
- `POSTGRES_PASSWORD`: `ALTER USER gamesmith PASSWORD '...'` first, then the env file, then `up -d`.

## 12. Trying the production stack on one machine

The stack runs without a domain: plain-HTTP site addresses make Caddy skip
certificates, and loopback hosts are allowed to use `http://`. This is how it
was verified (in an isolated Docker daemon, so it could not touch other
containers on the host):

```bash
# .env.production for a local trial (plus Clerk development keys)
APP_ADDRESS=http://app.localhost
PREVIEW_ADDRESS=http://preview.localhost
HTTP_PORT=18080
NEXT_PUBLIC_APP_URL=http://app.localhost:18080
SANDBOX_PREVIEW_ORIGIN=http://preview.localhost:18080
PREVIEW_PUBLIC_PORT=18080
SANDBOX_RUNTIME=runc              # no gVisor locally; never in production
SANDBOX_REQUIRE_GVISOR=false
CLERK_ALLOW_DEVELOPMENT_KEYS=true
```

Do not run a second sandbox manager against a Docker daemon that already has
one: it adopts the other's sandboxes on start and stops them on shutdown.

## Known limits

- Single VM: no failover. Postgres restore is about a minute of data at worst;
  the VM itself is a single point of failure.
- Game workspaces and snapshots live on the VM disk. File writes through the
  manager stop at 100 MB of source per game (the snapshot cap), but there is
  no filesystem quota per sandbox. Watch disk usage. They reach R2 only
  through the daily `deploy/backup.sh files` tarballs (at most a day old on
  restore).
- Housekeeping (in the worker, every 10 minutes; by hand with
  `npm run housekeeping`): deleted games are kept 30 days for undo, then
  their sandbox, snapshots, builds, assets and rows are removed. A deleted
  account's games go at once, and any subscription still live for a deleted
  account is revoked in Polar.
- All previews share one origin (`/p/<game>-<secret>/` paths on the preview
  domain). They are isolated from the app, but not from each other.
- The CSP keeps `'unsafe-inline'` for scripts (Next.js inline bootstrap without
  per-request nonces); every other source is pinned.
