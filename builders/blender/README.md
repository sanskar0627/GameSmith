# Blender worker

Every generated (or uploaded) 3D model goes through this before it lands in a
game (`lib/server/assets`, queue `blender-jobs`, one job at a time). Never
reached by browsers.

## What's inside

- Blender 4.5.18 LTS, the official Linux build from download.blender.org
  (checksum-pinned), run headless (`-b`, CPU only, Cycles for previews).
- gltf-transform 4.5.1 (meshopt geometry, WebP textures, texture resize).
- `server.mjs`: token-authenticated HTTP service, no dependencies.
- `scripts/prepare.mjs`: decodes `EXT_meshopt_compression` input (Blender
  can't import it). `scripts/process.py`: the Blender job.

## Pipeline

import GLB/glTF (embedded)/OBJ/FBX → drop bone-shape helper meshes → merge
duplicate vertices, drop loose geometry, recalc normals, apply transforms →
static props joined into one mesh → scale to the target height, center X/Z,
pivot on the ground → collapse-decimate to the triangle budget (first in the
modifier stack, so a pose is never baked) → rig check → retarget the animation
library when the skeleton matches (bone names normalized, 60% match needed) →
256 px Cycles preview → export LOD0 + LODs → gltf-transform optimize.

**Auto-rigging is not available.** Static models are reported as such
(`rigNote`); existing rigs and their animations are kept.

**Texture baking is skipped**: generators already deliver baked PBR textures;
textures are resized to `textureSize` by gltf-transform.

## API

All requests but `/health` need `Authorization: Bearer $WORKER_TOKEN` (24+ chars).

- `GET /health` → `{ ok, busy }`
- `POST /process`, body = model bytes, headers `x-gs-input: glb|gltf|obj|fbx`,
  `x-gs-options: <base64url JSON>` (`targetHeight`, `triangleBudget`, `lods`,
  `textureSize`, `animations`, `thumbnail`) → `{ ok, glb, lods[], thumbnail, report }`
  (base64). 409 while busy, 5-minute job timeout (process group killed).

## Animation library

`ANIM_LIBRARY_DIR` (default `/opt/anims`, empty in the image): GLB files with
one armature and its actions. Mount a CC0 set there (read-only).
`tests/make_anim_library.py` builds a test library from a rigged CC0 GLB.

## Build and run

```sh
docker build -t gamesmith-blender-worker builders/blender
docker network create --internal gamesmith-builder
docker run -d --name gamesmith-blender-worker --network gamesmith-builder \
  --read-only --tmpfs /tmp:size=512m --tmpfs /work:size=1g,uid=10001,gid=10001,mode=0700 \
  --memory 2g --memory-swap 2g --cpus 2 --pids-limit 256 --cap-drop ALL \
  --security-opt no-new-privileges -e WORKER_TOKEN=... gamesmith-blender-worker
```

Set `BLENDER_WORKER_URL` and `BLENDER_WORKER_TOKEN` for the app and worker.
Image: ~2.2 GB on disk (572 MB compressed). Measured on 2 CPUs: Khronos
SciFiHelmet (CC0, 30.3 MB, 23,358 triangles) → 515–553 KB, 8,000–12,000
triangles, LODs at 50% and 20%, 18–23 s.
