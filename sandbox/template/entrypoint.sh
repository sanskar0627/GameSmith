#!/bin/sh
set -eu

if [ ! -f /workspace/package.json ]; then
  cp -R /opt/template/files/. /workspace/
  rm -rf /workspace/templates
fi

if [ ! -e /workspace/node_modules ]; then
  ln -s /opt/template/node_modules /workspace/node_modules
fi

exec /opt/template/node_modules/.bin/vite --configLoader runner --host 0.0.0.0 --port 5173 --strictPort --base "${GS_BASE:-/}"
