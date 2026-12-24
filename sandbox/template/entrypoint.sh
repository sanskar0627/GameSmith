#!/bin/sh
# GameSmith sandbox entrypoint. Runs as the unprivileged `node` user.
set -eu

# First start: seed the workspace from the template (a restored snapshot
# already has its files).
if [ ! -f /workspace/package.json ]; then
  cp -R /opt/template/files/. /workspace/
  # Genre templates are copied in by the agent when a build uses one.
  rm -rf /workspace/templates
fi

# Dependencies are baked into the image: sandboxes have no network.
if [ ! -e /workspace/node_modules ]; then
  ln -s /opt/template/node_modules /workspace/node_modules
fi

# --configLoader runner: the default loader writes a temp file into node_modules,
# which is read-only (baked into the image). --base wins over vite.config.ts,
# game's config is edited.
exec /opt/template/node_modules/.bin/vite --configLoader runner --host 0.0.0.0 --port 5173 --strictPort --base "${GS_BASE:-/}"
