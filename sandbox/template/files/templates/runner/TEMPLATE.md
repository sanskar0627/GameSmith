# Runner template: how to make it THIS game

This project starts from GameSmith's production runner (a Subway Surfers class
endless runner). It already works, looks finished and passes the playtest.
Your job is to make it the player's game: a new world, hero, chaser,
obstacles, power-up names, colors, music and copy. Customize heavily; do not
rewrite it from scratch, and do not ship it unchanged.

## Files
| File | What it is | Edit? |
|---|---|---|
| src/game/theme.ts | Names, UI colors and fonts, sky (with stars), fog, light, grading, weather, ground, track look, every model id with tints, skins, music | YES: most of the work is here |
| src/game/theme-types.ts, theme-models.ts | The Theme type every theme.ts must satisfy, and the model preload list | No: template-owned |
| src/game/config.ts | Tuning: speeds, jump, spawn chances, coin layout, power-up durations, camera | YES: to change the feel |
| src/game/hook.ts | The game's signature idea. main.ts already calls start/update/coin/powerup/crash/end/home | YES: write the hook here (write_file the whole file) |
| src/game/ui.ts | All DOM screens (title, HUD, pause, game over, shop, missions) | Copy and small layout tweaks only |
| src/game/powerups.ts | Power-up icons built from primitives (magnet, jetpack, 2x) | Restyle `powerupIcon` to fit the world |
| src/game/missions.ts | Mission list (texts, goals, rewards) | Rename to fit the world |
| src/main.ts, track.ts, obstacles.ts, player.ts, animator.ts, chaser.ts, models.ts, world.ts, fx.ts, coins.ts, sound.ts, save.ts | The template's systems (wiring, track, obstacles, runner, camera, post, audio) | No: template-owned. Use their public API from hook.ts (outlines are in your instructions) |

## When GameSmith already themed it
On a first build GameSmith compiles a theme spec from the brief and writes theme.ts before you start (the spec is in src/game/.theme.json and in your instructions). Then the world, palette, weather, ground, models, HUD colors and music already match the brief, and a theme check compares the playtest screenshots against that spec. Don't rewrite theme.ts: change single values with edit_file, and keep `weather`, `sky`, `fog` and the ground looks. Put your effort into the signature idea (`THEME.hook.idea`) and the feel.

## Fast path (a first build takes about 6 tool calls)
The current contents of theme.ts, config.ts and hook.ts are already in your instructions: do not read them, and do not read the template-owned modules.
1. search_assets for the hero, chaser, obstacles and scenery the brief implies (1 to 3 searches).
2. write_file src/game/theme.ts: the whole file, every value re-themed (keep the shape and the types).
3. write_file src/game/hook.ts: the signature idea, using `ctx` (no main.ts edits needed).
4. edit_file src/game/config.ts only if the feel should change.
5. checkpoint. GameSmith also saves a first version automatically as soon as the re-themed game passes the playtest.

The look: world.ts already runs its own sky dome, bloom and grading driven by THEME.sky/fog/light/grade (the equivalent of the kit's addSky + createRenderPipeline, tuned for phones). Restyle through theme.ts; don't add createRenderPipeline or createPost on top.

## Customizing (what to change)
1. `THEME.id`, `title`, `tagline`, `words` (what coins, the chaser and the board are called in this world).
2. Palette: `ui`, `sky` (`stars` 0 to 1 for night and space, `cloudColor`), `fog`, `light`, `grade` (night/neon worlds: dark sky, colored fog, bloom 0.8+, `onPhones: true` only if the look depends on it).
   Weather: `weather` = { kind: none | snow | rain | embers | ash | leaves | petals | sparks | bubbles | dust | fireflies, density 0 to 1, colors }. Ground beside the track: `ground` = { pattern: plain | grass | snow | sand | dunes | rock | cracks | lava | grid | seabed | moon | leaves | tiles | jungle | water, color, detail, glow, glowIntensity } (a glowing pattern such as lava cracks or a neon grid also paves the walkways). Keep the runner, obstacles and coins readable: even at night keep `light.hemi` >= 1.2 with a light `hemiSky`, `sunIntensity` >= 1.8 and `exposure` >= 1; darken the sky and fog, not the light.
3. Models: use `search_assets` to find ids, then set `player.model`, `skins`, `chaser.model`, `obstacles.*`, `scenery.*`, `coin.model`. Characters must be rigged with run/jump clips (Quaternius characters have Run, Jump, Roll, Death; Kenney cube pets and mini characters have run/sprint and jump; a missing roll clip falls back to a tuck-and-spin). Use `skins[].tint`, `chaser.tint`, `obstacles.trainTint`/`lowTint` and `scenery.buildingTint`/`propTint`/`skylineTint` to recolor. Scale with `scenery.buildingScale`, `propScale`, `skylineScale` (or set `buildingHeight`/`propHeight`/`skylineHeight` in meters to normalize mixed packs), `obstacles.trainWidth`, `lowHeight`.
4. `track.style` ("rails" or "road") and its colors.
5. `music`: bpm and 2 to 3 sections that match the mood.
6. Then config.ts for feel (start/max speed, spawn chances, power-up durations).
7. The hook: add ONE signature idea in src/game/hook.ts (a weather effect, a special obstacle, a shield, a combo meter...). Keep the rest working.

## Rules
- Write model ids as full string literals ("pack/name"); never build them from pieces (the publish build copies only ids it can see).
- Keep: the title screen start on tap/Space, pause, game over with restart, `telemetry()` updates in main.ts, instancing (`Props`) for anything repeated, the draw-call budget (`window.__gamesmith.data.drawCalls` under ~150).
- Keep files under ~400 lines. For theme.ts and hook.ts prefer one write_file of the whole file over many edit_file calls.
- Progress (coins, skins, best score, missions) goes through save.ts, which syncs with the kit services and keeps a copy on the device. Call writeSave after changing it; never keep progress in raw localStorage (it lasts one visit on published games).
- Don't touch src/kit, vite.config.ts or package.json.
