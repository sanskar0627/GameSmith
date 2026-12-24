# Runner template: how to make it THIS game

This project starts from GameSmith's production runner (a Subway Surfers class
endless runner). It already works, looks finished and passes the playtest.
Your job is to make it the player's game: a new world, hero, chaser,
obstacles, power-up names, colors, music and copy. Customize heavily; do not
rewrite it from scratch, and do not ship it unchanged.

## Files
| File | What it is | Edit? |
|---|---|---|
| src/game/theme.ts | Names, UI colors and fonts, sky, fog, light, grading, track look, every model id, skins, music | YES: most of the work is here |
| src/game/config.ts | Tuning: speeds, jump, spawn chances, coin layout, power-up durations, camera | YES: to change the feel |
| src/game/ui.ts | All DOM screens (title, HUD, pause, game over, shop, missions) | Copy and small layout tweaks only |
| src/game/powerups.ts | Power-up icons built from primitives (magnet, jetpack, 2x) | Restyle `powerupIcon` to fit the world |
| src/game/missions.ts | Mission list (texts, goals, rewards) | Rename to fit the world |
| src/game/track.ts | Track bed, sidewalks, instanced buildings, street props, skyline | Only for new scenery ideas |
| src/game/obstacles.ts | Rows of trains, barriers, ramps; collisions | Only to add a new obstacle kind |
| src/game/player.ts, animator.ts, chaser.ts | Runner movement, animation states, chaser | Rarely |
| src/game/models.ts, world.ts, fx.ts, coins.ts, sound.ts, save.ts | Instancing, sky/post, juice and camera, coins, audio, saves | Rarely |
| src/main.ts | Wires everything; run state machine | Only for new mechanics |

## Customizing (do these, in this order)
1. `THEME.id`, `title`, `tagline`, `words` (what coins, the chaser and the board are called in this world).
2. Palette: `ui`, `sky`, `fog`, `light`, `grade` (night/neon worlds: dark sky, colored fog, bloom 0.8+, `onPhones: true` only if the look depends on it).
3. Models: use `search_assets` to find ids, then set `player.model`, `skins`, `chaser.model`, `obstacles.*`, `scenery.*`, `coin.model`. Characters must be rigged with run/jump clips (Quaternius characters have Run, Jump, Roll, Death; Kenney cube pets and mini characters have run/sprint and jump; a missing roll clip falls back to a tuck-and-spin). Use `skins[].tint` and `chaser.tint` to recolor. Scale with `scenery.buildingScale`, `propScale`, `skylineScale`, `obstacles.trainWidth`, `lowHeight`.
4. `track.style` ("rails" or "road") and its colors.
5. `music`: bpm and 2 to 3 sections that match the mood.
6. Then config.ts for feel (start/max speed, spawn chances, power-up durations).
7. The hook: add ONE signature idea in a small module under src/game/ wired from main.ts (a new power-up kind, a special obstacle, a weather effect...). Keep the rest working.

## Rules
- Write model ids as full string literals ("pack/name"); never build them from pieces (the publish build copies only ids it can see).
- Keep: the title screen start on tap/Space, pause, game over with restart, `telemetry()` updates in main.ts, instancing (`Props`) for anything repeated, the draw-call budget (`window.__gamesmith.data.drawCalls` under ~150).
- Keep files under ~400 lines. Read a file before editing it; prefer edit_file (at most 20 edits per call: split theme changes over two calls).
- Don't touch src/kit, vite.config.ts or package.json.
