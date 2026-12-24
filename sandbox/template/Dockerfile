FROM node:22-alpine

WORKDIR /opt/template
COPY files/package.json files/package-lock.json ./
RUN npm ci --no-audit --no-fund && npm cache clean --force
COPY files/ ./files/
COPY assets/library/ /opt/assets/
ENV GS_ASSETS_DIR=/opt/assets
COPY entrypoint.sh /usr/local/bin/gs-entrypoint
COPY fsop.mjs /opt/gs/fsop.mjs
RUN chmod 0555 /usr/local/bin/gs-entrypoint && chmod 0444 /opt/gs/fsop.mjs \
  && chmod -R a-w /opt/assets \
  && rm -rf ./files/node_modules \
  && mkdir -p /workspace && chown node:node /workspace

USER node
WORKDIR /workspace
ENV NODE_ENV=development
EXPOSE 5173
ENTRYPOINT ["/usr/local/bin/gs-entrypoint"]
