# Asset library pipeline

Builds the CC0 3D model library that is baked into the sandbox image
(`sandbox/template/assets/library`, mounted read-only at `/opt/assets`) and
the search manifest the agent's `search_assets` tool reads
(`lib/server/agent/assets-manifest.json`).

Only CC0 / public domain packs. `fetch.mjs` refuses a pack unless its
license file (or, for OpenGameArt mirrors without one, the OGA page) states
CC0, and records the evidence, source URL and archive sha256.

```bash
npm --prefix scripts/assets install
npm --prefix sandbox/template/files ci          # three, for thumbnails
node scripts/assets/fetch.mjs --work /tmp/gs-assets
# Blender 4.2 LTS exports the Quaternius .blend files with every action
# (their FBX files lack Run/Jump/Roll). Without --blender, FBX2glTF is used.
node scripts/assets/build.mjs --work /tmp/gs-assets --blender /path/to/blender
node scripts/assets/thumbs.mjs                  # 128 px previews (headless Chrome)
python3 -I scripts/assets/shrink_thumbs.py sandbox/template/assets/library/thumbs
```

Pick packs and files in `sources.json` (`pick`/`exclude` globs for Kenney
zips, `include` names for Quaternius). Output GLBs are meshopt-compressed
(`EXT_meshopt_compression`); the kit's `loadModel` decodes them with the
decoder bundled in three, so nothing is fetched at runtime.
