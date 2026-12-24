# syntax=docker/dockerfile:1.7
#
# GameSmith production images. Two targets share one dependency install:
#
#   docker build --target app    -t gamesmith-app .      Next.js (standalone server)
#   docker build --target worker -t gamesmith-worker .   agent worker + migrations
#
# The app's public settings are baked in at build time (Next inlines
# NEXT_PUBLIC_* and computes the CSP from them), so pass them as build args.
# None of them is a secret. Secrets are only ever runtime environment.

ARG NODE_IMAGE=node:22-alpine

FROM ${NODE_IMAGE} AS base
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app

# --- dependencies (dev included: both builds need them) ---
FROM base AS deps
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund --ignore-scripts

# --- Next.js build ---
FROM base AS app-build
ARG NEXT_PUBLIC_APP_URL
ARG NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY
ARG NEXT_PUBLIC_CLERK_PROXY_URL
ARG NEXT_PUBLIC_CLERK_SIGN_IN_URL=/sign-in
ARG NEXT_PUBLIC_CLERK_SIGN_UP_URL=/sign-up
ARG NEXT_PUBLIC_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL=/games
ARG NEXT_PUBLIC_CLERK_SIGN_UP_FALLBACK_REDIRECT_URL=/games
# Framed by the app; goes into the CSP frame-src.
ARG SANDBOX_PREVIEW_ORIGIN
ENV NEXT_PUBLIC_APP_URL=$NEXT_PUBLIC_APP_URL \
    NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=$NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY \
    NEXT_PUBLIC_CLERK_PROXY_URL=$NEXT_PUBLIC_CLERK_PROXY_URL \
    NEXT_PUBLIC_CLERK_SIGN_IN_URL=$NEXT_PUBLIC_CLERK_SIGN_IN_URL \
    NEXT_PUBLIC_CLERK_SIGN_UP_URL=$NEXT_PUBLIC_CLERK_SIGN_UP_URL \
    NEXT_PUBLIC_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL=$NEXT_PUBLIC_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL \
    NEXT_PUBLIC_CLERK_SIGN_UP_FALLBACK_REDIRECT_URL=$NEXT_PUBLIC_CLERK_SIGN_UP_FALLBACK_REDIRECT_URL \
    SANDBOX_PREVIEW_ORIGIN=$SANDBOX_PREVIEW_ORIGIN
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN --mount=type=cache,target=/app/.next/cache npm run build

# --- worker + migration bundle ---
FROM base AS worker-build
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN node scripts/build-worker.mjs

# --- app runtime: only the traced standalone server, no npm, no sources ---
FROM base AS app
ENV NODE_ENV=production \
    PORT=3000 \
    HOSTNAME=0.0.0.0
COPY --from=app-build /app/public ./public
COPY --from=app-build /app/.next/standalone ./
COPY --from=app-build /app/.next/static ./.next/static
# Files stay root-owned (read-only for the app); only the cache is writable.
# /data/builds: published games (PUBLISH_STORAGE_DIR). A new named volume
# mounted there starts out owned by node, like this folder.
RUN mkdir -p .next/cache /data/builds && chown node:node .next/cache /data/builds
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/health/live').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "server.js"]

# --- worker runtime: one bundled file per entry point ---
# Only the native packages the bundle can't inline (sharp for app icons,
# playwright-core for playtests/screenshots) are installed, plus the Capacitor
# template the ship jobs fill in. Playtests also need a browser: set
# PLAYTEST_CHROME_PATH (e.g. build with `apk add chromium` and point it at
# /usr/bin/chromium-browser); without it those steps say they're unavailable.
FROM base AS worker
ENV NODE_ENV=production \
    WORKER_HEARTBEAT_FILE=/tmp/worker-heartbeat
RUN --mount=type=bind,source=package.json,target=/tmp/package.json \
    npm install --no-save --omit=dev --no-audit --no-fund --prefix /app \
      "sharp@$(node -p "require('/tmp/package.json').dependencies.sharp")" \
      "playwright-core@$(node -p "require('/tmp/package.json').dependencies['playwright-core']")" \
  && npm cache clean --force
COPY --from=worker-build /app/dist ./dist
COPY --from=worker-build /app/drizzle ./drizzle
# The VM's compose file and deploy script travel with each release
# (scripts/deploy.sh reads them from here; see README "Deployment").
COPY deploy/vm/compose.yml ./deploy/compose.yml
COPY scripts/deploy.sh ./deploy/deploy.sh
COPY --from=worker-build /app/native ./native
USER node
# Alive while the worker's event loop keeps touching its heartbeat file.
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD ["node", "-e", "const s=require('fs').statSync(process.env.WORKER_HEARTBEAT_FILE);process.exit(Date.now()-s.mtimeMs<45000?0:1)"]
CMD ["node", "--enable-source-maps", "dist/worker.mjs"]
