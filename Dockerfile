# syntax=docker/dockerfile:1.7

ARG NODE_IMAGE=node:22-alpine
ARG WORKER_IMAGE=node:22-bookworm-slim

FROM ${NODE_IMAGE} AS base
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app

FROM base AS deps
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund --ignore-scripts

FROM base AS app-build
ARG NEXT_PUBLIC_APP_URL
ARG NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY
ARG NEXT_PUBLIC_CLERK_PROXY_URL
ARG NEXT_PUBLIC_CLERK_SIGN_IN_URL=/sign-in
ARG NEXT_PUBLIC_CLERK_SIGN_UP_URL=/sign-up
ARG NEXT_PUBLIC_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL=/games
ARG NEXT_PUBLIC_CLERK_SIGN_UP_FALLBACK_REDIRECT_URL=/games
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

FROM base AS worker-build
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN node scripts/build-worker.mjs

FROM base AS app
ENV NODE_ENV=production \
    PORT=3000 \
    HOSTNAME=0.0.0.0
COPY --from=app-build /app/public ./public
COPY --from=app-build /app/.next/standalone ./
COPY --from=app-build /app/.next/static ./.next/static
RUN mkdir -p .next/cache /data/builds && chown node:node .next/cache /data/builds
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/health/live').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "server.js"]

FROM ${WORKER_IMAGE} AS template-deps
WORKDIR /template
COPY sandbox/template/files/package.json sandbox/template/files/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --omit=optional --ignore-scripts --no-audit --no-fund \
  && rm -rf node_modules/.cache

FROM ${WORKER_IMAGE} AS worker
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    WORKER_HEARTBEAT_FILE=/tmp/worker-heartbeat \
    PLAYWRIGHT_BROWSERS_PATH=/opt/playwright \
    PLAYTEST_CHROME_PATH=/opt/chrome/chrome-headless-shell \
    PLAYTEST_CHROME_SANDBOX=off \
    PLAYTEST_GL=vulkan \
    PLAYTEST_TEMPLATE_DIR=/app/template \
    XDG_CONFIG_HOME=/tmp/.config \
    XDG_CACHE_HOME=/tmp/.cache
RUN --mount=type=bind,source=package.json,target=/tmp/package.json \
    npm install --no-save --omit=dev --no-audit --no-fund --prefix /app \
      "sharp@$(node -p "require('/tmp/package.json').dependencies.sharp")" \
      "playwright-core@$(node -p "require('/tmp/package.json').dependencies['playwright-core']")" \
  && node node_modules/playwright-core/cli.js install --with-deps --only-shell chromium \
  && apt-get update \
  && apt-get install -y --no-install-recommends mesa-vulkan-drivers \
  && rm -rf /opt/playwright/ffmpeg-* /var/lib/apt/lists/* /var/cache/apt/* \
  && ln -s "$(dirname "$(find /opt/playwright -type f -name chrome-headless-shell)")" /opt/chrome \
  && npm cache clean --force \
  && "$PLAYTEST_CHROME_PATH" --version
COPY --from=template-deps /template/node_modules ./template/node_modules
COPY sandbox/template/files/package.json sandbox/template/files/tsconfig.json ./template/
COPY sandbox/template/files/src ./template/src
COPY sandbox/template/files/templates ./template/templates
RUN node template/node_modules/typescript/bin/tsc --version
COPY --from=worker-build /app/dist ./dist
COPY --from=worker-build /app/drizzle ./drizzle
COPY deploy/vm/compose.yml ./deploy/compose.yml
COPY scripts/deploy.sh ./deploy/deploy.sh
COPY --from=worker-build /app/native ./native
RUN mkdir -p /data/builds && chown node:node /data/builds
USER node
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD ["node", "-e", "const s=require('fs').statSync(process.env.WORKER_HEARTBEAT_FILE);process.exit(Date.now()-s.mtimeMs<45000?0:1)"]
CMD ["node", "--enable-source-maps", "dist/worker.mjs"]
