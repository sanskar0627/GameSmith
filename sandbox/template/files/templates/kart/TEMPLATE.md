# Kart template: how to make it THIS game

This project starts from GameSmith's production kart racer (a Mario Kart
class arcade racer). It already works, looks finished and passes the
playtest. Your job is to make it the player's game: a new world, racers,
karts, track shape, colors, music and copy. Customize heavily; do not
rewrite it from scratch, and do not ship it unchanged.

## Files
| File | What it is | Edit? |
|---|---|---|
| src/game/theme.ts | Names, UI theme, sky (physical or gradient with stars), fog, light, grade, weather, ground and runoff looks, track colors, racers (models, tints, colors), scenery models, particles, music | YES: most of the work is here |
| src/game/theme-types.ts, theme-models.ts | The Theme type every theme.ts must satisfy, and the model preload list | No: template-owned |
| src/game/config.ts | Laps, rivals, track control points and width, boost pads, kart handling, drift, boosts, AI skill and rubber-banding, camera | YES: track shape and feel |
| src/game/ui.ts | Title with racer select, HUD (position, lap, time, speed, drift meter), countdown, pause, results, touch pads | Copy and small layout tweaks only |
| src/game/scenery.ts | Instanced trees, bushes, stands, tents, flags, billboards and the start gantry | Only for new scenery ideas |
| src/game/track.ts | Road, curbs, runoff, walls, start line and boost pads built from the layout | Only for a new track feature |
| src/game/layout.ts | Pure track math: spline, projection, racing line, standings | Rarely |
| src/game/kart.ts, ai.ts | Handling, drift and boosts, AI drivers | Rarely |
| src/game/fx.ts, sound.ts, world.ts, models.ts, save.ts | Particles and skids, audio, sky and post, instancing, saves | Rarely |
| src/main.ts | Wires everything; race state machine | Only for new mechanics |

## When GameSmith already themed it
On a first build GameSmith compiles a theme spec from the brief and writes theme.ts before you start (the spec is in src/game/.theme.json and in your instructions). Then the world, palette, weather, ground, models, HUD colors and music already match the brief, and a theme check compares the playtest screenshots against that spec. Don't rewrite theme.ts: change single values with edit_file, and keep `weather`, `sky`, `fog` and the ground looks. Put your effort into the signature idea (`THEME.hook.idea`) and the feel.

## Fast path (a first build should take about 10 tool calls)
1. search_assets for the karts or vehicles, racers and scenery the brief implies (2 to 4 searches; kenney-car has karts with drivers, race cars and road vehicles; kenney-racing has stands, tents, flags, billboards).
2. read_file src/game/theme.ts, then rewrite it with write_file (one call: every value re-themed).
3. edit_file src/game/config.ts: new `track.points` for a new circuit (8 to 24 [x, z] points in meters, a closed loop, keep points at least 45 m apart from any other part of the track), and feel numbers.
4. The hook: one small new module, wired into main.ts with one edit_file (read main.ts first and copy text exactly).
5. checkpoint. You do NOT need to read ui.ts, track.ts, kart.ts, ai.ts or the kit to re-theme.

## Customizing (what to change)
1. `THEME.id`, `title`, `tagline`, `words` (what laps, boosts and drifts are called in this world).
2. UI: `ui.theme` (arcade, glass, neon, storybook, minimal, candy) plus `overrides`, `logo` colors.
3. Look: `sky` (`mode` "physical" for daylight, "gradient" for dusk, night, space, underwater or lava skies with `top`/`horizon`/`bottom`/`sun`/`stars`; elevation 2 to 10 = sunset, 30+ = midday), `fog`, `light`, `grade` (a GRADES name: vivid golden moonlit cinematic neon dreamy retro bleak noir) and `gradeTweaks`, `bloom`. Night or neon: darker fog and sky, grade "neon" or "moonlit", bloom strength 0.6+, keep `light.hemi` >= 0.6 and `sunIntensity` >= 1.6 so karts stay readable.
4. Track colors in `track` (asphalt, curbs, walls, boost `pad`). The infinite field is `ground` and the strip between curb and wall is `runoff`, each { pattern: plain | grass | snow | sand | dunes | rock | cracks | lava | grid | seabed | moon | leaves | tiles | jungle | water, color, detail, glow, glowIntensity } (runoff "lava" gives visible lava beside the road). `weather` = { kind: none | snow | rain | embers | ash | leaves | petals | sparks | bubbles | dust | fireflies, density 0 to 1, colors }.
5. Racers: `player` and `rivals` (name, model id, optional `tint`, HUD `color`). Karts must face +Z; if a model faces another way set `modelYaw`. `kartHeight` scales every kart.
6. Scenery: tree, bush and rock sets (models, `tint`, height, count, distance from the wall), stands, tents, flags, billboards, gantry, each with a scale.
7. `music`: bpm and 2 to 3 sections that match the mood.
8. Then config.ts: laps, `track.points`, `width`, `boostPads` (fraction of the lap and lateral offset), kart speeds, drift charge and boost times, AI skill.
9. The hook: ONE signature idea in a small module under src/game/ wired from main.ts (item boxes, a shortcut, weather, a moving hazard on the track...). Keep the rest working.

## Rules
- Write model ids as full string literals ("pack/name"); never build them from pieces (the publish build copies only ids it can see).
- Keep: title start on tap/Space, the countdown, pause, results with restart, `telemetry()` updates in main.ts, instancing (`Props`) for anything repeated, the draw-call budget (`window.__gamesmith.data.drawCalls` under ~150).
- Keep files under ~400 lines. Read a file before editing it; prefer edit_file (at most 20 edits per call: split theme changes over two calls).
- Don't touch src/kit, vite.config.ts or package.json.
