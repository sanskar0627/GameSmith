# GameSmith Blender worker: cleans, decimates, LODs and compresses 3D models
# before they reach a game (lib/server/assets). Headless Blender (official
# Linux build, LTS) + gltf-transform, behind a tiny token-authenticated HTTP
# service. One job at a time; jobs need no network.
#
# Build context is this folder:
#   docker build -t gamesmith-blender-worker builders/blender
# Behind an HTTP proxy: --build-arg HTTPS_PROXY=http://host:port

FROM node:24-bookworm-slim AS tools
WORKDIR /opt/gltf
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

FROM node:24-bookworm-slim
# Blender 4.5 is the current LTS line (supported into 2027). Pinned by checksum
# from download.blender.org/release/Blender4.5/blender-4.5.18.sha256.
ARG BLENDER_VERSION=4.5.18
ARG BLENDER_SERIES=4.5
ARG BLENDER_SHA256=1109ac2261edee8d1074283ddefc6f150a7590e1d6c73ac00144ce64cc81ffad

# X11/GL client libraries the official build links against (no display is used:
# Blender runs with -b and renders previews with Cycles on the CPU).
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl xz-utils \
     libx11-6 libxi6 libxxf86vm1 libxfixes3 libxrender1 libxkbcommon0 libsm6 libice6 libgl1 libegl1 libglu1-mesa libxext6 libxcursor1 libxinerama1 libxrandr2 \
  && rm -rf /var/lib/apt/lists/*

RUN curl -fsSL "https://download.blender.org/release/Blender${BLENDER_SERIES}/blender-${BLENDER_VERSION}-linux-x64.tar.xz" -o /tmp/blender.tar.xz \
  && echo "${BLENDER_SHA256}  /tmp/blender.tar.xz" | sha256sum -c - \
  && mkdir -p /opt/blender \
  && tar -xJf /tmp/blender.tar.xz -C /opt/blender --strip-components=1 \
  && rm /tmp/blender.tar.xz \
  # Prebuilt CUDA/HIP kernels and translations are data files CPU-only background jobs never load.
  # (The oneAPI kernel library is linked at startup, so it stays.)
  && rm -rf /opt/blender/${BLENDER_SERIES}/datafiles/locale \
  && find /opt/blender \( -name "*.cubin" -o -name "*.fatbin" -o -name "*.ptx" -o -name "*.hipfb" -o -name "*.zst" -path "*cycles/lib*" \) -print0 | xargs -0 -r rm -f \
  && /opt/blender/blender -b --factory-startup -noaudio --python-expr "import bpy; print('blender', bpy.app.version_string)"

COPY --from=tools /opt/gltf/node_modules /opt/gltf/node_modules
COPY scripts/prepare.mjs /opt/gltf/prepare.mjs
COPY server.mjs /opt/worker/server.mjs
COPY scripts /opt/worker/scripts
# Optional animation library for retargeting onto rigged humanoids (GLB files
# with one armature each, CC0 only). Empty by default.
COPY anims /opt/anims

RUN useradd --system --uid 10001 --home-dir /work --create-home worker

USER worker
WORKDIR /work
ENV NODE_ENV=production PORT=4300 BLENDER_BIN=/opt/blender/blender GLTF_TRANSFORM=/opt/gltf/node_modules/.bin/gltf-transform GLTF_PREPARE=/opt/gltf/prepare.mjs ANIM_LIBRARY_DIR=/opt/anims
EXPOSE 4300
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:4300/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "/opt/worker/server.mjs"]
