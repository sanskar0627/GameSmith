/**
 * Genre playbooks: what makes each kind of game feel right, in terms the
 * kit can build. Only the chosen genre's playbook goes into the prompt.
 */

export type GenrePlaybook = {
  id: string;
  name: string;
  pitch: string;
  loop: string;
  mechanics: string[];
  camera: string;
  controls: string;
  feel: string;
  physics: string;
  modules: string[];
  pitfalls: string[];
  /** Default acceptance checks the playtest and review hold the build to. */
  acceptance: string[];
  look: string;
};

export const GENRES: readonly GenrePlaybook[] = [
  {
    id: "platformer",
    name: "3D platformer",
    pitch: "Run and jump across platforms, collect things, reach the goal.",
    loop: "Move, jump between platforms, grab collectibles, avoid hazards, reach the exit; next level is a bit harder.",
    mechanics: [
      "Variable jump height (cut upward velocity when jump is released early)",
      "Coyote time 0.1 s and jump buffer 0.12 s (kit PlatformerBody does both)",
      "Moving platforms carry the player; falling below the world respawns at the last checkpoint",
      "3 to 5 collectibles per level, a visible goal with a beacon",
    ],
    camera: "kit FollowCamera behind and above (offset 0,4,8), lerp 6, look-ahead in move direction.",
    controls: "WASD/arrows move relative to camera, Space jump, touch: kit on-screen stick + jump button.",
    feel: "Snappy acceleration (top speed in 0.15 s), strong gravity (-30), squash on land, dust burst, jump sfx with slight pitch variance.",
    physics: "kit physics: AABB platforms with PlatformerBody (gravity -30, max fall speed 25).",
    modules: ["src/game/level.ts (platform layout data + builder)", "src/game/player.ts", "src/game/pickups.ts", "src/game/hud.ts", "src/main.ts (state machine + loop)"],
    pitfalls: ["Floaty jumps (gravity too low)", "Camera that lags so far the player can't see landings", "Platforms the same colour as the background"],
    acceptance: ["Player moves with WASD/arrows and jumps with Space", "Landing on platforms works; falling respawns", "Collectibles update a HUD counter", "Reaching the goal shows a win screen with restart"],
    look: "Outdoor: addSky (elevation 25 to 40) plus createRenderPipeline with the art direction's grade and tuneShadows(sun, game).follow(player.position) so platforms read in depth.",
  },
  {
    id: "endless-runner",
    name: "Endless runner",
    pitch: "Auto-run forward, dodge between lanes, speed ramps up.",
    loop: "Run forward automatically, switch lanes/jump/slide to dodge obstacles, collect coins, survive as long as possible; speed rises over time.",
    mechanics: [
      "3 lanes with fast tweened lane changes (100 ms)",
      "Obstacles and coins spawned in chunks from a pool, recycled behind the camera",
      "Speed ramps from 12 to 30 over two minutes; score = distance + coins",
      "Near-miss bonus with a small slow-mo",
    ],
    camera: "Low behind camera (0,3,6), slight FOV increase with speed, shake on hits.",
    controls: "Left/Right or A/D change lane, Up/W/Space jump, Down/S slide; swipe on touch (kit Input swipe).",
    feel: "World scrolls toward the player (move the world, not the player). Speed lines at high speed. Coins chime in a rising scale.",
    physics: "No rigid bodies: lane positions + AABB overlap tests (kit overlapsAABB).",
    modules: ["src/game/track.ts (chunk spawner + pool)", "src/game/runner.ts", "src/game/hud.ts", "src/main.ts"],
    pitfalls: ["Spawning impossible patterns (always leave a free lane)", "Allocating meshes every spawn (pool them)", "No sense of speed"],
    acceptance: ["Lane switching responds instantly to input", "Obstacles end the run with a game over screen and restart", "Speed and score increase over time", "Best score kept in localStorage"],
    look: "addSky (or a dark gradient for night looks) plus createRenderPipeline; light fog hides the spawn horizon. Use InstancedPool or ChunkManager for the track.",
  },
  {
    id: "arena-shooter",
    name: "Arena shooter",
    pitch: "Top-down twin-stick arena, waves of enemies, power-ups.",
    loop: "Move and aim, shoot waves of enemies that grow in number and variety, grab power-ups, survive; boss every 5 waves.",
    mechanics: [
      "Twin-stick: WASD move, mouse aim + hold to shoot (auto-fire with a fire rate)",
      "3 enemy types with distinct shapes/colours/behaviours (chaser, shooter, splitter)",
      "Wave director: spawn at arena edges with a telegraph ring 0.6 s before",
      "Pooled bullets and enemies, i-frames after taking damage",
    ],
    camera: "Top-down angled (0,22,14) looking at the player, slight lead toward the aim point, kit shake on hits and kills.",
    controls: "WASD move, mouse aim, left click/hold shoot, Space dash; touch: kit twin sticks.",
    feel: "Hit flash (emissive white 60 ms), knockback, hitStop 40 ms on kills, particle bursts in enemy colour, screen shake scaled by damage.",
    physics: "Circle-vs-circle overlap (kit overlapsSphere) on the XZ plane; arena bounds clamp.",
    modules: ["src/game/arena.ts", "src/game/player.ts", "src/game/enemies.ts (types + director)", "src/game/bullets.ts (pool)", "src/game/hud.ts", "src/main.ts"],
    pitfalls: ["Enemies spawning on top of the player", "Bullets that are hard to see", "Unbounded arrays of bullets (pool + cap)"],
    acceptance: ["Player moves with WASD and aims at the pointer", "Shooting kills enemies with feedback", "Waves advance and the HUD shows wave, score, health", "Death shows game over with restart"],
    look: "createRenderPipeline with bloom for bullets and hits (emissive above 1), addRoomEnvironment or a dark sky for enclosed arenas, tuneShadows for the arena light.",
  },
  {
    id: "puzzle",
    name: "Grid puzzle",
    pitch: "Turn-based grid puzzles: push, match, rotate or connect.",
    loop: "Read the board, make moves, solve the level in as few moves as possible, advance through hand-made levels of rising difficulty.",
    mechanics: [
      "Board state as plain data (2D array); rendering derives from state",
      "Undo (Z) and restart level (R) with full state history",
      "5 or more hand-designed levels as string maps, each teaching one idea",
      "Move counter and a par/star rating",
    ],
    camera: "Fixed isometric-ish view (orthographic or low-FOV perspective) framing the whole board; gentle idle sway is fine.",
    controls: "Arrows/WASD or click/tap on tiles; Z undo, R restart.",
    feel: "Every move tweens (120 ms, easeOutBack), invalid moves shake the piece and play a soft thud, solving plays a cascade and confetti.",
    physics: "None. Discrete grid logic only.",
    modules: ["src/game/levels.ts (string maps)", "src/game/board.ts (rules, pure)", "src/game/view.ts (meshes + tweens)", "src/game/hud.ts", "src/main.ts"],
    pitfalls: ["Unsolvable levels (solve each one yourself before shipping)", "Logic tangled with rendering", "Input accepted during an animation"],
    acceptance: ["Moves apply with animation and a move counter", "Undo and restart work", "Solving a level advances to the next", "Final level shows a completion screen"],
    look: "createRenderPipeline with a soft grade and ssao; addRoomEnvironment(game) for a tabletop look; frameArea for the board.",
  },
  {
    id: "racing",
    name: "Arcade racer",
    pitch: "Drift around a closed track, beat the clock or rivals.",
    loop: "Race laps around a track, take corners with drifts and boosts, beat lap times or AI rivals.",
    mechanics: [
      "Arcade car model: acceleration, top speed, grip that drops while drifting, boost from long drifts",
      "Track from a CatmullRom spline: road mesh, checkpoints and lap counting",
      "Off-road slows the car; walls bounce it back",
      "Lap timer, best lap in localStorage, countdown 3-2-1-GO",
    ],
    camera: "Chase camera (kit FollowCamera, offset 0,3,-7 behind the car), FOV kick on boost, slight roll in drifts.",
    controls: "W/Up throttle, S/Down brake/reverse, A/D or Left/Right steer, Space drift/handbrake, Shift boost.",
    feel: "Tire smoke particles in drifts, skid marks (kit Trail on the ground), engine pitch follows speed (kit engineTone), speed lines.",
    physics: "Custom vehicle on a plane: velocity in car space, lateral friction, spline distance for track bounds.",
    modules: ["src/game/track.ts (spline + mesh + checkpoints)", "src/game/car.ts", "src/game/race.ts (laps, timer)", "src/game/hud.ts", "src/main.ts"],
    pitfalls: ["Steering that is too twitchy at low speed", "Lap counted by crossing the line backwards", "Camera jitter (smooth it)"],
    acceptance: ["Car accelerates, steers and brakes", "Laps count only through all checkpoints in order", "Lap timer and best time show on the HUD", "Finishing the race shows results with restart"],
    look: "addSky with a low sun (elevation 5 to 15) for long shadows, createRenderPipeline, tuneShadows(sun, game).follow(car.position).",
  },
  {
    id: "tower-defense",
    name: "Tower defense",
    pitch: "Build towers along a path to stop waves of creeps.",
    loop: "Earn coins, place and upgrade towers along a path, survive waves of enemies that follow it; lose lives when they reach the end.",
    mechanics: [
      "Path as waypoints; enemies follow it with speed and health per type",
      "3 tower types (rapid, splash, slow) with range rings and upgrade levels",
      "Placement on a grid with hover preview (valid green / invalid red)",
      "Wave preview and a 'next wave' button; coins per kill",
    ],
    camera: "Angled top-down (orthographic works well), pan with WASD/drag, zoom with wheel within limits.",
    controls: "Click to select tower type and place, click a tower to upgrade/sell, Space starts the next wave.",
    feel: "Projectiles with trails, enemies flash on hit and pop into particles, coins fly to the HUD counter.",
    physics: "None beyond distance checks; projectiles home toward targets.",
    modules: ["src/game/map.ts (grid + path)", "src/game/enemies.ts", "src/game/towers.ts", "src/game/waves.ts", "src/game/hud.ts (build menu)", "src/main.ts"],
    pitfalls: ["Towers placeable on the path", "No clear range feedback", "Enemy health invisible (add bars)"],
    acceptance: ["Towers can be placed only on valid tiles", "Towers shoot enemies in range", "Lives and coins update; waves advance", "Losing all lives shows game over with restart"],
    look: "addSky plus createRenderPipeline with ssao (top-down boards read better with contact shadows), tuneShadows sized to the map.",
  },
  {
    id: "physics-sandbox",
    name: "Physics toy",
    pitch: "Knock things over, stack, launch: playful physics puzzles.",
    loop: "Aim and launch or drop objects to topple structures or reach targets with limited shots; 3-star scoring per level.",
    mechanics: [
      "kit physics World with boxes and spheres (gravity, restitution, friction, sleeping)",
      "Slingshot or click-to-throw aiming with a dotted trajectory preview",
      "Targets that count as hit when knocked off or moved past a threshold",
      "Limited shots, level reset, satisfying chain reactions",
    ],
    camera: "Side or 3/4 view framing the structure, slow push-in on the last falling pieces.",
    controls: "Drag to aim and release to launch (mouse/touch), R reset, N next level.",
    feel: "Impacts make sound scaled by velocity, dust bursts, slow-motion on the final target.",
    physics: "kit World: up to ~80 bodies, fixed timestep 1/60 with substeps, sleeping bodies stop costing time.",
    modules: ["src/game/levels.ts", "src/game/launcher.ts", "src/game/targets.ts", "src/game/hud.ts", "src/main.ts"],
    pitfalls: ["Jittery stacks (use sleeping and substeps)", "Variable timestep physics", "Too many bodies for the frame budget"],
    acceptance: ["Dragging aims with a preview and releasing launches", "Objects collide and topple believably", "Hitting all targets completes the level", "Out of shots shows retry"],
    look: "addSky or addRoomEnvironment plus createRenderPipeline with ssao; tuneShadows so stacks read.",
  },
  {
    id: "rhythm",
    name: "Rhythm game",
    pitch: "Hit notes on the beat; timing windows and combos.",
    loop: "Notes scroll toward a hit line in time with a generated beat; press the matching key on time to build combo and score.",
    mechanics: [
      "Beat clock from AudioContext.currentTime (never from frame time)",
      "Procedural track: kit Sequencer plays drums/bass at a BPM; notes generated from the pattern",
      "Timing windows: perfect 45 ms, good 90 ms, miss beyond",
      "Combo multiplier, health bar that drains on misses",
    ],
    camera: "Fixed, slightly tilted highway receding into the distance; pulse on the beat.",
    controls: "D F J K (4 lanes) or arrows; tap lanes on touch.",
    feel: "Hit line flashes per lane, 'PERFECT' popups, background pulses with the kick, combo breaks sound a scratch.",
    physics: "None.",
    modules: ["src/game/song.ts (pattern + sequencer)", "src/game/highway.ts", "src/game/judge.ts (timing, pure)", "src/game/hud.ts", "src/main.ts"],
    pitfalls: ["Syncing to requestAnimationFrame time (drifts)", "Audio not unlocked until a user gesture (start on click/key)", "Unreadable note lanes"],
    acceptance: ["Music starts after the first input", "Notes judged by timing with on-screen feedback", "Combo and score update", "Song end shows results with restart"],
    look: "createRenderPipeline with strong bloom on notes and beat pulses (setGrade on the beat), dark sky or gradient background.",
  },
  {
    id: "survival",
    name: "Survival roguelite",
    pitch: "Auto-attacking hero, hordes of enemies, level-up choices.",
    loop: "Move to survive hordes, weapons fire automatically, collect XP gems to level up and pick 1 of 3 upgrades; survive 5 minutes.",
    mechanics: [
      "Auto weapons with cooldowns (orbit blades, projectiles, area pulses)",
      "XP gems with magnet pickup; level-up pauses and offers 3 random upgrades",
      "Spawn director ramps density over time; elites every minute",
      "InstancedMesh for crowds (hundreds of enemies), kit SpatialHash for collisions",
    ],
    camera: "Top-down follow, slightly angled, smooth.",
    controls: "WASD/arrows move only; click/1-2-3 pick upgrades; touch: kit stick.",
    feel: "Enemies flash and burst, gem pickup chimes rise in pitch, level-up freeze-frame with a radial flash.",
    physics: "kit SpatialHash for enemy-player and enemy-weapon overlaps.",
    modules: ["src/game/player.ts", "src/game/horde.ts (instanced enemies + director)", "src/game/weapons.ts", "src/game/upgrades.ts", "src/game/hud.ts", "src/main.ts"],
    pitfalls: ["One mesh per enemy (use InstancedMesh)", "O(n²) collision", "Upgrades that do nothing visible"],
    acceptance: ["Player moves; weapons fire on their own", "Enemies die with feedback and drop XP", "Level-up offers choices that change play", "Death or survival timer end shows results with restart"],
    look: "addSky plus createRenderPipeline; InstancedPool for hordes; tuneShadows(sun, game).follow(hero.position).",
  },
  {
    id: "flyer",
    name: "Flight / space flyer",
    pitch: "Fly through rings or asteroid fields, dodge and boost.",
    loop: "Fly forward through a 3D course, steer through rings or around hazards, collect boosts, reach the end or survive.",
    mechanics: [
      "Banking flight model: steering rolls the craft, pitch with up/down",
      "Course from a spline with rings; missing rings costs time",
      "Boost meter recharged by rings",
      "Collisions with asteroids/terrain cost shield",
    ],
    camera: "Chase camera behind with lag, FOV and shake on boost.",
    controls: "WASD/arrows steer, Shift boost, mouse optional.",
    feel: "Speed lines, engine glow, ring pass whoosh with rising pitch, starfield or cloud parallax.",
    physics: "Sphere overlap for rings and hazards.",
    modules: ["src/game/course.ts", "src/game/ship.ts", "src/game/hazards.ts", "src/game/hud.ts", "src/main.ts"],
    pitfalls: ["Inverted controls without telling the player", "No sense of speed", "Course that can't be seen ahead"],
    acceptance: ["Ship steers and banks with input", "Rings and hazards register", "Boost and shield show on the HUD", "Finish or crash shows results with restart"],
    look: "addSky (high turbidity for haze, or a dark sky for space) plus createRenderPipeline with bloom for engines and rings.",
  },
  {
    id: "brawler",
    name: "Arena brawler",
    pitch: "Close-range combat with combos, dodges and knockback.",
    loop: "Fight waves of melee enemies with light/heavy attacks, dodge, and knock enemies out of the arena.",
    mechanics: [
      "Attack states with startup/active/recovery frames and hitboxes",
      "Light combo (3 hits), heavy attack with knockback, dodge with i-frames",
      "Enemy AI: approach, telegraph (wind-up glow), attack, recover",
      "Ring-out: enemies knocked off the platform are defeated",
    ],
    camera: "Angled follow cam keeping all nearby enemies in frame.",
    controls: "WASD move, J light, K heavy, L or Shift dodge; mouse buttons as alternatives.",
    feel: "Heavy hitStop on impacts (80 ms heavy, 40 ms light), knockback arcs, shake, damage numbers.",
    physics: "Knockback velocity with friction; sphere overlap hitboxes (kit overlapsSphere).",
    modules: ["src/game/fighter.ts (state machine shared by player and enemies)", "src/game/ai.ts", "src/game/arena.ts", "src/game/hud.ts", "src/main.ts"],
    pitfalls: ["Attacks without telegraphs", "Mashing beats everything", "Hitboxes invisible and inconsistent"],
    acceptance: ["Attacks hit enemies in front with feedback", "Dodge avoids damage", "Enemies telegraph before attacking", "Defeat or clearing waves shows a result with restart"],
    look: "addRoomEnvironment or addSky plus createRenderPipeline (cinematic or vivid grade), tuneShadows, CameraDirector punch and slowMo on big hits.",
  },
];

export function getGenre(id: string | undefined | null): GenrePlaybook | undefined {
  return GENRES.find((g) => g.id === id);
}

export function genreCatalog(): string {
  return GENRES.map((g) => `- ${g.id}: ${g.pitch}`).join("\n");
}

export function renderGenre(genre: GenrePlaybook): string {
  return `## Genre playbook: ${genre.name}
Loop: ${genre.loop}
Mechanics:
${genre.mechanics.map((m) => `- ${m}`).join("\n")}
Camera: ${genre.camera}
Controls: ${genre.controls}
Feel: ${genre.feel}
Physics: ${genre.physics}
Suggested modules: ${genre.modules.join("; ")}
Pitfalls: ${genre.pitfalls.join("; ")}
Look: ${genre.look}`;
}
