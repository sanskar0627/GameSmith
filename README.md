# GameSmith

GameSmith turns a game idea into a playable experience. Describe a world in a sentence, let the workspace shape the concept, and move from an early prompt to a game you can return to and play.

The product is built around a warm, tactile visual system: editorial typography, pixel details, dithered scenes, and an interface designed to make game creation feel focused rather than technical.

## Status

GameSmith is under active development. Working end to end today: sign-in, the game library, the AI agent ("Smith") that builds and edits a game in its own Docker sandbox with a live preview, playtests in headless Chrome and saves versions; the live code editor and zip download; publishing to a public play page; BYOK keys and sparks billing (Polar); and app store shipping (Android builds, store assets, Google Play uploads, Xcode project). Deployment to a single VM runs from CI. Genre templates, a 3D asset library and an asset generation pipeline are in progress.

## Stack

- [Next.js](https://nextjs.org/) 16 with the App Router
- [React](https://react.dev/) 19 and TypeScript
- [Clerk](https://clerk.com/) for authentication
- [AI SDK](https://ai-sdk.dev/) 7 with Anthropic, OpenAI, OpenRouter and Fal providers
- [PostgreSQL](https://www.postgresql.org/) 18 with [Drizzle ORM](https://orm.drizzle.team/)
- Redis with [BullMQ](https://docs.bullmq.io/) (agent and ship job queues, live run events, rate limits)
- Docker sandboxes per game (gVisor in production) running Vite + three.js
- [Polar](https://polar.sh/) for payments, Playwright + headless Chrome for playtests
- [Tailwind CSS](https://tailwindcss.com/) 4 with custom design tokens
- [shadcn/ui](https://ui.shadcn.com/) and Base UI primitives
- [Lucide](https://lucide.dev/) for interface icons
- ESLint for code quality

## Requirements

- Node.js 22.12 or newer
- npm
- Docker Desktop (Postgres, Redis and the game sandboxes run in containers)
- A Clerk application for local authentication

## Run it locally

These are the exact steps on macOS. Linux is the same without Docker Desktop.

1. Install the tools once: [Docker Desktop](https://www.docker.com/products/docker-desktop/) and Node.js 22 (`brew install node@22`). Open Docker Desktop and wait until it says Docker is running.

2. Get the code and its dependencies:

   ```bash
   git clone https://github.com/sanskar0627/GameSmith.git
   cd GameSmith
   npm install
   ```

3. Create `.env.local` and paste your Clerk development keys (dashboard.clerk.com, API keys) into `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY`:

   ```bash
   cp .env.example .env.local
   ```

   To pay for models with sparks, also set a `PLATFORM_*` key (for example `PLATFORM_OPENROUTER_API_KEY`). Without one, users can still run models with their own keys (Settings > API keys).

4. Start everything GameSmith depends on with one command:

   ```bash
   npm run services
   ```

   It fills in any missing local secrets in `.env.local` (`POSTGRES_PASSWORD`, `REDIS_PASSWORD`, `SANDBOX_MANAGER_TOKEN`, sandbox URLs; values are never printed), opens Docker Desktop if it isn't running, builds the game sandbox image the first time (a few minutes), starts Postgres, Redis, the sandbox manager and the preview proxy, and applies the database migrations. Run it again any time; it only does what is missing. `npm run services -- --rebuild` rebuilds the images after you change `sandbox/`.

5. Start the app:

   ```bash
   npm run dev
   ```

   Open [http://localhost:3000](http://localhost:3000). Agent runs execute inside `npm run dev` by default, so no worker is needed. To run them the way production does (BullMQ queue plus a separate worker), set `AGENT_QUEUE=redis` in `.env.local` and use `npm run dev:all`, which starts the app and a worker together.

6. When something looks wrong, ask the doctor. It checks Node, `.env.local`, Docker, the containers, ports 3000/5432/6379/4100/4101, the database connection and migrations, Redis, the sandbox image, the manager token and (with `AGENT_QUEUE=redis`) the worker, and prints the exact fix for each problem:

   ```bash
   npm run doctor
   ```

After pulling new code, run `npm run services` (or just `npm run db:migrate`) so new migrations are applied. `npm run services:stop` stops the containers; your data stays in Docker volumes.

### What you see when a service is down

GameSmith no longer shows the generic "The forge sputtered" page for a missing dependency:

| Missing | What the app shows (development) | Production |
| --- | --- | --- |
| Postgres (Docker stopped) | "Postgres is offline." page with the commands to run | "GameSmith is catching its breath." |
| Pending migration | "The database needs an update." with `npm run db:migrate` | Same calm page |
| Sandbox manager | Preview: "Sandboxes are offline." with `npm run services`, retrying on its own; New game shows a notice; runs refuse to start (nothing is charged) | "Preview is temporarily unavailable. Your game is saved." |
| Redis with `AGENT_QUEUE=redis` | "The run queue is offline." instead of a spinner that never ends | Calm "try again in a minute" |
| No worker with `AGENT_QUEUE=redis` | "Waiting for a worker. Start one with npm run worker" while the run stays queued | "Waiting for a free builder" |

`GET /api/health` reports whether the app can reach the database, Redis and the sandbox manager.

## Available Scripts

| Command | Purpose |
| --- | --- |
| `npm run services` | Start Postgres, Redis, the sandbox manager and preview proxy, build the sandbox image if needed, and migrate (`-- --rebuild` to rebuild images) |
| `npm run services:stop` | Stop those containers (data is kept) |
| `npm run doctor` | Check the whole local setup and print the fix for anything missing |
| `npm run dev` | Start the development server with hot reload |
| `npm run dev:all` | Start the app and an agent worker together, with `AGENT_QUEUE=redis` |
| `npm run lint` | Run ESLint across the project |
| `npm run typecheck` | Type-check the project (run `npx next typegen` first for route types) |
| `npm test` | Run the test suite against the `gamesmith_test` database |
| `npm run db:up` / `db:down` | Start or stop the local Postgres container |
| `npm run db:generate` | Write a SQL migration after changing `lib/db/schema.ts` |
| `npm run db:migrate` | Apply pending migrations |
| `npm run db:studio` | Browse the database in Drizzle Studio |
| `npm run redis:up` | Start the local Redis container (agent queue and events) |
| `npm run worker` | Run the agent worker (when `AGENT_QUEUE=redis`) |
| `npm run build:worker` | Bundle the worker and the migration script into `dist/` (production image) |
| `npm run sandbox:install` / `sandbox:build` / `sandbox:up` / `sandbox:down` | Install, build, start or stop the game sandboxes (see `sandbox/README.md`) |
| `npm run sandbox:test` / `sandbox:smoke` | Sandbox manager unit tests / an end-to-end Docker check |
| `npm run build` | Create a production build |
| `npm run start` | Serve the production build locally |

## Project Structure

```text
app/
	(site)/             Public landing and entry pages
	(auth)/             Clerk sign-in and sign-up routes
	(app)/              Protected app: library, new game, workspace (g/[gameId]), ship wizard, settings
	play/               Public play pages and published game files (play/[gameId]/b/...)
	install/            Install links for Android builds (QR code)
	design-system/      Development-only component and token preview
	api/                Route handlers: games (runs + SSE, sandbox, files, versions, publish, ship), webhooks, health
components/           UI by feature (app, workspace, editor, games, ship, settings) and ui/ primitives
lib/
	auth.ts             Authentication boundary (requireUser, requireApiUser)
	env.ts              Validated server environment
	ai/ billing/ games/ ship/ workspace/   Client-safe catalogs, rules and type contracts
	db/                 Drizzle client and schema
	server/             Server-only data access and services: agent/, sandbox/, games/, ship/, billing/, ai/
worker/               Agent and ship job worker (BullMQ)
sandbox/              Sandbox manager + preview proxy, and the per-game template (Vite, three.js, the art kit)
builders/android/     Android build service (Gradle) used by the ship wizard
native/               Capacitor template for the Android and iOS apps
drizzle/              SQL migrations (generated, committed)
deploy/ docs/         VM deployment (docs/deploy.md); docs/architecture.md is a local-only design doc
tests/                Vitest integration tests (real Postgres)
proxy.ts              Clerk request proxy (not the authorization boundary)
```

## Authentication

Clerk middleware attaches authentication state to requests, but it is not the authorization boundary. Protected pages and server operations use the helpers in [`lib/auth.ts`](lib/auth.ts):

- `requireUser()` redirects signed-out visitors to Clerk sign-in.
- `requireApiUser()` throws an unauthorized error for API and server-action flows.

When adding protected resources, validate both authentication and resource ownership at the point where the resource is accessed. For games, use `requireGameAccess(gameId, "read" | "write")` from [`lib/server/games/access.ts`](lib/server/games/access.ts); it reports every denial as "not found".

### Provider keys (BYOK)

Users can save their own Anthropic, OpenAI, OpenRouter and Fal keys in Settings > API keys. A key is checked with a free provider request, encrypted with AES-256-GCM (bound to the user and provider) and stored in `provider_keys`; only its last 4 characters are ever shown. Plaintext keys stay on the server: see [`lib/server/keys.ts`](lib/server/keys.ts) and [`lib/server/ai/access.ts`](lib/server/ai/access.ts). The model catalog and prices live in [`lib/ai/models.ts`](lib/ai/models.ts).

To rotate the encryption key, put a new entry first in `KEY_ENCRYPTION_KEYS` and keep the old one after it (`2:<new>,1:<old>`). Saved keys are re-encrypted as they are next used.

### Sparks and payments

Agent work is paid in sparks (see [`lib/billing/pricing.ts`](lib/billing/pricing.ts) for plans, packs and the spark rate). Each user has a wallet with a monthly allowance and pack sparks; every change is a row in the append-only `spark_ledger`, written in the same transaction and keyed for idempotency. A run holds sparks when it starts and settles actual usage when it ends ([`lib/server/billing/runs.ts`](lib/server/billing/runs.ts)).

Payments go through [Polar](https://polar.sh). Create one product per offer (Forge and Studio monthly subscriptions, two sparks packs), put their ids and an organization access token in the `POLAR_*` variables, and add a webhook to `<app url>/api/webhooks/polar` for `order.paid`, `order.refunded` and the `subscription.*` events. Sparks are only granted by the verified webhook. Use `POLAR_SERVER=sandbox` until you go live.

### Game sandboxes

Each game runs in its own isolated container with a live preview. The app reaches them through the sandbox manager; see [`sandbox/README.md`](sandbox/README.md) for the security model, local setup (`npm run sandbox:build`, `sandbox:up`, `sandbox:smoke`) and the gVisor setup for the VM. Owner-only routes: `POST/GET/DELETE /api/games/:id/sandbox`, `GET /api/games/:id/files`, `GET/PUT/PATCH/DELETE /api/games/:id/files/<path>` (`PATCH` renames: `{ "to": "src/new.ts" }`), and `GET /api/games/:id/download` (the source as a zip).

### The agent

Smith, the agent, builds the game in its sandbox: it can ask one question, proposes a brief, writes files, and saves playable versions (checkpoints). Runs are started with `POST /api/games/:id/runs` (a prompt, an answer, approving the brief, or the saved first prompt) and stream to the workspace over server-sent events (`GET /api/games/:id/runs/:runId/events`, resumable with `Last-Event-ID`); `POST .../cancel` stops one. Only one run per game at a time. Sparks are held when a run starts and settled from real token usage when it ends; runs on the player's own key cost no sparks. When the game crashes in the preview, the template reports the error and the workspace offers "Ask Smith to fix it".

How runs execute is set by `AGENT_QUEUE`:

- `inline` (local default): the run executes inside `npm run dev`. Nothing else to start.
- `redis` (production default): the app queues runs in BullMQ and a separate worker executes them; events go through Redis Streams. Start Redis with `npm run redis:up` and the worker with `npm run worker` (`AGENT_CONCURRENCY` runs per process).

The agent needs sandboxes (below) and a model it can use: a platform key (`PLATFORM_*`) for models paid with sparks, or your own key in Settings > API keys. The code lives in [`lib/server/agent`](lib/server/agent) (runner, tools, prompt, event bus, queue) and [`worker/main.mts`](worker/main.mts). Set `TEST_REDIS_URL` to also run the Redis integration test.

### Live editor

`/g/:id/files` is the game's code editor: its real files from the sandbox, a CodeMirror editor and the running preview side by side. Edits save shortly after you stop typing (or with Cmd/Ctrl+S) and Vite hot-reloads the preview. You can create, rename and delete files and download the source as a zip. `package.json` can be edited but not renamed or deleted, because the sandbox re-seeds the starter template without it. Without sandboxes running, the page says so; `/g/demo/files` keeps the read-only review fixtures.

### User sync

User rows are kept in sync two ways:

- **Webhook:** `POST /api/webhooks/clerk` handles `user.created`, `user.updated` and `user.deleted`. In the Clerk dashboard, add an endpoint for those events and put its signing secret in `CLERK_WEBHOOK_SIGNING_SECRET`.
- **On first visit:** the app layout calls `ensureUser()`, which creates the row if the webhook has not arrived yet (or cannot reach your machine during local development).

## Design System

The development-only design system is available at `/design-system` while running locally. It documents and previews the Ember on Bone visual language, including typography, color tokens, controls, loading states, dither scenes, and agent feedback patterns.

The standalone preview at [`public/preview-demo.html`](public/preview-demo.html) can also be opened directly in a browser.

## Development Guidelines

- Keep server-side authorization close to the resource it protects.
- Reuse shared components from `components/ui` before introducing new primitives.
- Preserve the established Ember on Bone typography, spacing, color, and focus styles.
- Keep user-facing routes accessible with keyboard navigation and visible focus states.
- Run `npm run lint`, `npm run typecheck` and `npm test` before opening a pull request.
- Change the schema in `lib/db/schema.ts`, then run `npm run db:generate` and commit the migration.

## Deployment

GameSmith runs on the same VM as PokerLLM and M9M (169.58.4.35), next to them and without touching them:

- `gamesmith.sanskarshukla.com`: the app.
- `play-gamesmith.sanskarshukla.com`: game previews and published games. Untrusted game code gets its own origin, so it can never read the app's cookies or pages.

The PokerLLM Caddy, which already owns ports 80 and 443, serves both hosts and gets their certificates. GameSmith brings its own Postgres 18, Redis, worker, sandbox manager and preview proxy (`deploy/vm/compose.yml`), on its own networks. Only the app and the preview proxy join `pokerllm_default`, so Caddy can reach them. Every GameSmith service name starts with `gamesmith-`, because on that shared network PokerLLM's `app`, `postgres` and `redis` already answer to the short names.

### How a release works

- Every push to `main` runs lint, typecheck, the tests (with Postgres and Redis) and the build (`.github/workflows/ci.yml`). If they pass, GitHub builds the images and stores them on ghcr.io (`ghcr.io/sanskar0627/gamesmith/{app,worker,sandbox-manager,sandbox,postgres}`), tagged with the commit. It then tells the server to release that commit. The sandbox, manager, Postgres and Android builder images are rebuilt only when their folder changes.
- The server only runs `/root/gamesmith/deploy.sh` (`scripts/deploy.sh`). The step-by-step log is in `/root/gamesmith/logs/last-deploy.log`:
  1. Downloads the images.
  2. Backs up the database. It keeps the last 10 backups in `/root/gamesmith/backups`, and checks each one before going on.
  3. Updates the database structure.
  4. Starts the new app and worker next to the old ones. Only when the new app answers `/api/health` (database, Redis, sandboxes) does the old one stop, so a release that fails to start never takes the site down. It is removed, its log is saved, and the old version keeps serving.
- The old worker stops taking runs and lets running ones finish, for up to `WORKER_DRAIN_SECONDS` (5 minutes). Anything still running then is stopped: its work is saved and its sparks settled.
- Running game sandboxes keep running through a release. The sandbox manager restarts only when its own code changed: that saves and stops the running games, and players start them again. A new game template is used by games started after the release.
- Migrations run while the old version is still serving, so they must work with the old code too. Add columns and tables in one release, and drop old ones in a later release.
- The key GitHub uses can only start that script. Pause releases with `gh variable set AUTO_DEPLOY --body off` (`on` resumes). After changing `scripts/deploy.sh`, run the bootstrap again to install it; a release that carries a newer one says so in its log.
- After a release GitHub opens the live site: `scripts/check-pages.mjs` checks the public pages, sign-in redirects, security headers and health, and that the game host serves nothing of the app. `node scripts/check-pages.mjs http://localhost:3000 --no-deps` checks a local production build.
- `.github/workflows/check-site.yml` opens `/api/health` every ten minutes. It reports an outage to Sentry when the `SENTRY_DSN` secret is set (`scripts/check-site.sh`).

### One-time setup

1. **Server.** From the repository, as root on the VM. Make the deploy key first with `ssh-keygen -t ed25519 -N '' -C gamesmith-deploy -f gamesmith_deploy`.

   ```bash
   tar -c deploy/bootstrap.sh deploy/Caddyfile.gamesmith deploy/vm scripts/deploy.sh |
     ssh root@169.58.4.35 'rm -rf /root/gamesmith-setup && mkdir -p /root/gamesmith-setup && tar -x -C /root/gamesmith-setup'
   ssh root@169.58.4.35 bash /root/gamesmith-setup/deploy/bootstrap.sh --caddy --deploy-key "'$(cat gamesmith_deploy.pub)'"
   ```

   `deploy/bootstrap.sh` is safe to run again. Each step runs only if it is not done yet, and it never stops, restarts or edits another project's containers. At the end it checks that every other container is still the same one, still up.

   - Installs gVisor (`runsc`) and registers it with Docker. It also turns on `live-restore`, so containers keep running whenever Docker itself restarts. Both are applied with a configuration reload (`systemctl reload docker`), not a restart, so PokerLLM and M9M keep serving. The previous `/etc/docker/daemon.json` is saved next to it.
   - Creates `/root/gamesmith/.env` (chmod 600) with generated passwords, the sandbox token and `KEY_ENCRYPTION_KEYS`. **Copy `KEY_ENCRYPTION_KEYS` into your password manager**: without it, saved API keys are lost. It never overwrites a value. Every setting is described in `deploy/vm/env.example`.
   - Installs `deploy.sh` and pins the deploy key to it in `/root/.ssh/authorized_keys`, as `command="/root/gamesmith/deploy.sh",no-pty,no-port-forwarding,...`.
   - Prints the server's host keys for `DEPLOY_KNOWN_HOSTS`.
   - `--caddy` adds the two GameSmith sites (`deploy/Caddyfile.gamesmith`) to `/root/pokerllm/Caddyfile`, between `# >>> gamesmith` and `# <<< gamesmith` markers. It checks the result with `caddy validate`, then reloads Caddy gracefully, which is the one change to PokerLLM's setup. If validation fails, the file is put back. The file is edited in place, because it is mounted into the container as a single file; an editor that replaces the file (like `sed -i`) would leave Caddy reading the old one. Without `--caddy` it prints the two commands to do it by hand.

2. **DNS** (Vercel, which manages `sanskarshukla.com`):

   ```bash
   vercel dns add sanskarshukla.com gamesmith A 169.58.4.35
   vercel dns add sanskarshukla.com play-gamesmith A 169.58.4.35
   ```

   Caddy gets the certificates by itself once these resolve.

3. **Clerk production instance.** In the Clerk dashboard, create the production instance with the domain `gamesmith.sanskarshukla.com`. Then:

   - Add the CNAMEs from its **Domains** page in Vercel. They are usually `clerk.gamesmith` to `frontend-api.clerk.services`, `accounts.gamesmith` to `accounts.clerk.services`, and `clkmail.gamesmith`, `clk._domainkey.gamesmith` and `clk2._domainkey.gamesmith` to the targets shown there. Copy the exact values from the dashboard.
   - Turn on Google and GitHub sign-in with your own OAuth apps. The callback URL is shown on each connection's page; production cannot use Clerk's shared credentials.
   - Add a webhook to `https://gamesmith.sanskarshukla.com/api/webhooks/clerk` for `user.created`, `user.updated` and `user.deleted`.
   - Under allowed subdomains (Frontend API), allow only `gamesmith.sanskarshukla.com`.
   - Put `pk_live_...`, `sk_live_...` and the webhook's `whsec_...` into `/root/gamesmith/.env`. The app accepts only session tokens issued for its own origin (`authorizedParties` in `proxy.ts`).

4. **GitHub** (repository settings, environment `production`):

   | Name | Kind | Value |
   | --- | --- | --- |
   | `DEPLOY_KEY` | secret | the private key `gamesmith_deploy` |
   | `DEPLOY_HOST` | variable | `root@169.58.4.35` |
   | `DEPLOY_KNOWN_HOSTS` | variable | the lines bootstrap printed (`169.58.4.35 ssh-ed25519 AAAA...`) |
   | `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | variable | `pk_live_...` (built into the app; the same as on the server) |
   | `NEXT_PUBLIC_APP_URL`, `SANDBOX_PREVIEW_ORIGIN` | variables, optional | only if the hosts change (defaults: the two above) |
   | `SENTRY_DSN` | secret, optional | outage reports from the site check |

   Then push to `main`, or run the CI workflow on `main`. The first release starts everything.

### Rollback

- A release that does not become healthy rolls itself back, and the old version never stopped serving.
- To go back to an earlier commit, use Actions, then CI, then **Run workflow** on `main` with that commit's full sha. It skips the build and releases the images already on ghcr.io. On the server, `/root/gamesmith/deploy.sh <sha>` does the same with images still on the server. The previous release's images are kept.
- A database backup is made before every release. To restore one, stop the app and worker first, because restoring replaces the data:

  ```bash
  cd /root/gamesmith
  docker compose --env-file .env stop gamesmith-app gamesmith-worker
  docker run --rm -i --network gamesmith_data -e PGPASSWORD="$(sed -n 's/^POSTGRES_PASSWORD=//p' .env)" postgres:18-alpine \
    pg_restore --clean --if-exists --no-owner -h gamesmith-postgres -U gamesmith -d gamesmith < backups/gamesmith-<time>-<sha>.dump
  docker compose --env-file .env up -d gamesmith-app gamesmith-worker
  ```

  Off-site backups with point-in-time restore (pgBackRest to R2) are set up by putting the bucket settings in `/root/gamesmith/.env.backup` (see `docs/deploy.md`).

### Day to day

```bash
cd /root/gamesmith
docker compose --env-file .env ps                        # what runs
docker compose --env-file .env logs -f gamesmith-app     # also gamesmith-worker, gamesmith-manager
ssh root@169.58.4.35 check                               # with the deploy key: prints "ready"
```

Game sandboxes get one Docker network each. Docker's default address pools allow about 30 networks on the whole VM, so keep `SANDBOX_MAX_RUNNING` at 20 or less (the default is 6, sized for a shared VM). To build the production app locally: `npm run build && npm run start`. For a VM of its own, see `compose.prod.yml` and `docs/deploy.md`.

## License

This project is currently private and not licensed for redistribution.
