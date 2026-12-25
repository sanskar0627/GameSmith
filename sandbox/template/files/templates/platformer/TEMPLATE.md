# Platformer template: how to make it THIS game

This project starts from GameSmith's production 3D platformer (a Mario 3D
World class game). It already works, looks finished and passes the
playtest. Your job is to make it the player's game: a new world, hero,
enemies, pickups, level looks, levels, music and copy. Customize heavily;
do not rewrite it from scratch, and do not ship it unchanged.

## Files
| File | What it is | Edit? |
|---|---|---|
| src/game/theme.ts | Names, UI theme, hero skins and clip names, enemy, pickup models, per-level looks (sky, fog, light, grade, weather, platform colors, the sea below, decor and backdrop), particles, music | YES: most of the work is here |
| src/game/theme-types.ts, theme-models.ts | The Theme type every theme.ts must satisfy, and the model preload list | No: template-owned |
| src/game/levels.ts | The levels as data: platforms, moving platforms, enemy patrols, coins (line/arc/ring helpers), 3 stars, checkpoints, springs, spikes, start and goal | YES: new layouts |
| src/game/config.ts | Movement, jump, gravity, hearts, stomp and spring bounce, camera, scoring | YES: to change the feel |
| src/game/ui.ts | Title with skin select, level select, HUD, pause, level complete, game over | Copy and small layout tweaks only |
| src/game/level.ts | Builds a level: merged platform meshes, Rapier colliders, movers, pickups, decor | Only for a new level feature |
| src/game/player.ts, enemies.ts | Hero on the Rapier character controller with animation states; patrolling enemies | Rarely |
| src/game/fx.ts, sound.ts, world.ts, models.ts, save.ts | Particles, audio, sky and post, instancing, saves | Rarely |
| src/main.ts | Wires everything; level flow, pickups and collisions | Only for new mechanics |

## When GameSmith already themed it
On a first build GameSmith compiles a theme spec from the brief and writes theme.ts before you start (the spec is in src/game/.theme.json and in your instructions). Then the world, palette, weather, ground, models, HUD colors and music already match the brief, and a theme check compares the playtest screenshots against that spec. Don't rewrite theme.ts: change single values with edit_file, and keep `weather`, `sky`, `fog` and the ground looks. Put your effort into the signature idea (`THEME.hook.idea`) and the feel.

## Fast path (a first build should take about 10 tool calls)
1. search_assets for the hero, the enemy and the decor the brief implies (2 to 4 searches; heroes need idle, walk, run, jump and fall clips: kenney-platformer characters and kenney-mini-characters have them, Quaternius characters have Idle/Walk/Run/Jump; enemies need a walk clip).
2. read_file src/game/theme.ts, then rewrite it with write_file (one call: every value re-themed, set `player.clips` and `enemy.walk`/`die` to the model's clip names).
3. edit_file src/game/levels.ts if the levels should change (names, coin patterns, a new platform or two), config.ts for feel.
4. The hook: one small new module, wired into main.ts with one edit_file (read main.ts first and copy text exactly).
5. checkpoint. You do NOT need to read ui.ts, level.ts, player.ts or the kit to re-theme.

## Customizing (what to change)
1. `THEME.id`, `title`, `tagline`, `words` (what coins, stars, hearts and worlds are called).
2. UI: `ui.theme` (candy, arcade, glass, neon, storybook, minimal) plus `overrides`, HUD and logo colors.
3. Hero: `skins` (name, model, unlock stars), `player.height`, `player.clips`.
4. Enemy: `enemy.model`, height, tint, clip names. Pickups: coin, star, heart, checkpoint flag, goal, spring, spikes.
5. `looks` (one per level, by `level.look`): sky, fog, light, grade (vivid golden moonlit cinematic neon dreamy retro bleak noir) and tweaks, platform `top`/`side`/`stone` colors, the sea below the islands (`water`, `waterDetail`, `waterPattern` such as water, lava, seabed, snow or grid, `waterGlow` for lava and neon), `weather` (kind, density, colors), decor models on platforms and `backdrop` models (big rocks, trees or towers around the level, `backdropHeight` in meters). `sky.mode` "gradient" uses `top`/`horizon`/`bottom`/`sun`/`stars`. Keep hemi >= 0.6 and sun >= 1.6 so the hero stays readable.
6. `music`: bpm and sections that match the mood.
7. Levels: jump height is about 2.2 m and a running jump crosses about 4.5 m; springs launch about 7 m. Keep gaps under 3.5 m, steps up under 1.6 m, movers that never pass through platforms, one checkpoint per ~30 m, and every star reachable.
8. The hook: ONE signature idea in a small module under src/game/ (a power-up, a new hazard, a boss at the goal, weather...). Keep the rest working.

## Rules
- Write model ids as full string literals ("pack/name"); never build them from pieces (the publish build copies only ids it can see).
- Keep: title start on tap/Space, pause, level complete and game over with retry, `telemetry()` updates in main.ts, instancing (`Props`) for repeated decor, the draw-call budget (`window.__gamesmith.data.drawCalls` under ~150).
- Keep files under ~400 lines. Read a file before editing it; prefer edit_file (at most 20 edits per call).
- Don't touch src/kit, vite.config.ts or package.json.
