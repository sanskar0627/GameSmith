import { Vector3 } from "three";

import { CameraDirector, Combo, createGame, createPhysics, FloatingText, FollowCamera, HitStop, Input, isTouchDevice, loadRapier, preloadModels, setupMobile, Shockwaves, stopwatch, telemetry, type Physics } from "./kit";
import { CONFIG } from "./game/config";
import { Enemies } from "./game/enemies";
import { Fx } from "./game/fx";
import { LevelWorld } from "./game/level";
import { LEVELS } from "./game/levels";
import { safeModel, tintModel } from "./game/models";
import { Player } from "./game/player";
import { blankRecord, loadSave, totalStars, writeSave } from "./game/save";
import { Sound } from "./game/sound";
import { THEME } from "./game/theme";
import { themeModels } from "./game/theme-models";
import { Ui } from "./game/ui";
import { createWorld } from "./game/world";

type State = "loading" | "title" | "menu" | "intro" | "playing" | "paused" | "dying" | "complete" | "over";

const touch = isTouchDevice();
const pixelRatio = touch ? CONFIG.quality.maxPixelRatioTouch : CONFIG.quality.maxPixelRatioDesktop;
const game = createGame({ fov: CONFIG.camera.fov, shadows: true, maxPixelRatio: pixelRatio });
const world = createWorld(game, THEME.looks[0]!);
const input = new Input({ touch: { stick: true, buttons: ["action"], labels: { action: "JUMP" } } });
const save = loadSave();
const sound = new Sound();
const stats = telemetry();
const fx = new Fx(game.scene);
const enemies = new Enemies(game.scene);
const hitStop = new HitStop();
const pops = new FloatingText(game.camera, { size: 26, color: THEME.ui.star });
const rings = new Shockwaves(game.scene, game.camera, THEME.particles.star, 10);
const coinStreak = new Combo(CONFIG.feel.coinWindow, 5, 4);
let stompChain = 0;
let bonus = 0;
let restartClock: (() => number) | null = null;
let restartFrame = 0;

let physics!: Physics;
let player!: Player;
let level: LevelWorld | null = null;
let levelIndex = 0;
let state: State = "loading";
let resumeTo: State = "playing";
let time = 0;
let levelTime = 0;
let coins = 0;
let stomps = 0;
let stateTimer = 0;
const respawn = new Vector3();
const stars = [false, false, false];

const rig = new FollowCamera(game.camera, game.scene, { damping: CONFIG.camera.damping, lookAhead: 0.18, lookHeight: CONFIG.camera.lookHeight });
const director = new CameraDirector(game, { follow: rig, blend: 1 });

const ui = new Ui(save, {
  play: (i) => void playLevel(i),
  pause: () => pauseGame(),
  resume: () => resumeGame(),
  retry: () => void playLevel(levelIndex),
  next: () => void playLevel(Math.min(LEVELS.length - 1, levelIndex + 1)),
  levels: () => openMenu(),
  home: () => void goHome(),
  skin: (dir) => void cycleSkin(dir),
  toggleMute: () => sound.toggleMute(),
  muted: () => sound.muted,
});

const mobile = setupMobile({
  orientation: "both",
  renderer: game.renderer,
  maxPixelRatio: pixelRatio,
  onPause: () => {
    if (state === "playing") pauseGame();
  },
});

function yaw() {
  return LEVELS[levelIndex]?.cameraYaw ?? 0;
}

function cameraOffset() {
  const c = CONFIG.camera;
  const portrait = game.camera.aspect < 1;
  const pull = portrait ? c.portraitPullback * (1 - game.camera.aspect) * 1.4 : 0;
  const raise = portrait ? c.portraitRaise * (1 - game.camera.aspect) * 1.4 : 0;
  const d = c.distance + pull;
  const a = yaw();
  return new Vector3(Math.sin(a) * d, c.height + raise, Math.cos(a) * d);
}

game.onResize(() => rig.offset.copy(cameraOffset()));

function skinIndex() {
  return Math.max(0, THEME.skins.findIndex((s) => s.id === save.skin));
}

function showSkin() {
  const skin = THEME.skins[skinIndex()]!;
  ui.setSkin(skin.name, skin.model, skin.stars, totalStars(save) >= skin.stars);
}

async function equipSkin() {
  const skin = THEME.skins[skinIndex()]!;
  const model = await safeModel(skin.model, { height: THEME.player.height });
  tintModel(model.scene, skin.tint);
  player.setModel(model);
}

async function cycleSkin(dir: number) {
  if (state !== "title") return;
  sound.click();
  const owned = THEME.skins.filter((s) => totalStars(save) >= s.stars);
  const i = owned.findIndex((s) => s.id === save.skin);
  const next = owned[(i + dir + owned.length) % owned.length];
  if (!next) return;
  save.skin = next.id;
  writeSave(save);
  showSkin();
  await equipSkin();
}

async function loadLevel(index: number) {
  levelIndex = index;
  const def = LEVELS[index]!;
  const look = THEME.looks[def.look % THEME.looks.length]!;
  level?.dispose();
  level = new LevelWorld(game.scene, physics, def, look, game.quality);
  world.apply(look);
  await level.build();
  enemies.spawn(def.enemies);
  respawn.set(...def.start);
  player.respawn(respawn);
  player.hearts = CONFIG.player.hearts;
  rig.offset.copy(cameraOffset());
  coins = 0;
  stomps = 0;
  bonus = 0;
  levelTime = 0;
  stars.fill(false);
  ui.resetHud();
}

async function boot() {
  await Promise.all([preloadModels(themeModels()).catch(() => undefined), loadRapier()]);
  physics = await createPhysics({ gravity: { x: 0, y: -25, z: 0 } });
  player = new Player(game.scene, physics, new Vector3(...LEVELS[0]!.start));
  player.onJump = () => {
    sound.jump();
    fx.jump(player.position);
  };
  player.onLand = (speed) => {
    if (state !== "playing") return;
    sound.land(speed);
    fx.land(player.position, speed);
    if (speed > 16) director.shake(0.25);
  };
  const enemyModel = await safeModel(THEME.enemy.model, { height: THEME.enemy.height });
  enemies.setModel(enemyModel);
  await equipSkin();
  rig.target = player.root;
  await loadLevel(0);
  showSkin();
  setupTitle();
  ui.setReady();
}

function setupTitle() {
  state = "title";
  game.paused = false;
  director.orbit(player.root, { radius: 7.5, height: 2.6, speed: 0.22 });
  player.anim?.play("idle");
  ui.showTitle();
  sound.stopMusic();
}

async function goHome() {
  sound.click();
  if (levelIndex !== 0) await loadLevel(0);
  setupTitle();
}

function openMenu() {
  sound.click();
  game.paused = false;
  state = "menu";
  sound.stopMusic();
  ui.showLevels();
}

async function playLevel(index: number) {
  if (state === "loading") return;
  const retry = index === levelIndex && (state === "playing" || state === "paused" || state === "over" || state === "complete" || state === "dying" || state === "intro");
  restartClock = retry ? stopwatch() : null;
  restartFrame = stats.frames;
  sound.click();
  game.paused = false;
  game.timeScale = 1;
  hitStop.clear();
  pops.clear();
  coinStreak.reset();
  stompChain = 0;
  state = "loading";
  await loadLevel(index);
  const def = LEVELS[index]!;
  ui.showHud();
  if (retry) {
    director.follow(CONFIG.feel.retryBlend);
    if (restartClock) stats.data.restartWorkMs = restartClock();
    state = "playing";
    stateTimer = 0;
    sound.startMusic();
    return;
  }
  ui.intro(index, def.name);
  const g = new Vector3(...def.goal);
  const s = new Vector3(...def.start);
  const off = cameraOffset();
  director.rail(
    [g.clone().add(new Vector3(0, 9, 10)), g.clone().lerp(s, 0.5).add(new Vector3(0, 12, 14)), s.clone().add(off).add(new Vector3(0, 2, 2))],
    { seconds: CONFIG.camera.introSeconds, lookAt: player.root, onDone: () => director.follow(0.6) },
  );
  state = "intro";
  stateTimer = CONFIG.camera.introSeconds;
  sound.startMusic();
}

function pauseGame() {
  if (state !== "playing" && state !== "intro") return;
  resumeTo = state;
  state = "paused";
  game.paused = true;
  sound.stopMusic();
  ui.showPause();
}

window.addEventListener("keydown", (e) => {
  if (state !== "paused" || e.repeat || (e.code !== "Escape" && e.code !== "KeyP")) return;
  resumeGame();
  input.endFrame();
});

function resumeGame() {
  if (state !== "paused") return;
  state = resumeTo;
  game.paused = false;
  sound.startMusic();
  ui.showHud();
}

function hurt(from: Vector3) {
  if (!player.hurt(from)) return;
  sound.hurt();
  fx.hurt(player.position);
  world.flash(0.25);
  director.shake(0.4);
  hitStop.trigger(CONFIG.feel.hitStopHurt, 0.05);
  coinStreak.reset();
  stompChain = 0;
  if (player.hearts <= 0) dieOut();
}

function dieOut() {
  state = "dying";
  stateTimer = 1.6;
  player.die();
  sound.lose();
  sound.stopMusic();
  save.deaths++;
  writeSave(save);
  director.slowMo(0.4, 0.6);
}

function fell() {
  sound.fall();
  player.hearts--;
  if (player.hearts <= 0) {
    dieOut();
    return;
  }
  player.respawn(respawn);
  player.invulnerable = CONFIG.player.invulnerable;
  director.follow(0.4);
  ui.toast("Oops!");
}

function complete() {
  state = "complete";
  stateTimer = 2.4;
  sound.win();
  sound.stopMusic();
  player.cheer();
  fx.celebrate(player.position);
  director.orbit(player.root, { radius: 6, height: 2.2, speed: 0.5, blend: 1 });
  const def = LEVELS[levelIndex]!;
  const rec = save.levels[def.id] ?? blankRecord();
  const timeBonus = Math.max(0, Math.round((CONFIG.score.timeBonusFrom - levelTime) * CONFIG.score.timeBonusPerSecond));
  const score = coins * CONFIG.score.coin + stars.filter(Boolean).length * CONFIG.score.star + stomps * CONFIG.score.stomp + bonus + timeBonus;
  const record = rec.bestTime === null || levelTime < rec.bestTime;
  rec.done = true;
  rec.stars = rec.stars.map((s, i) => s || stars[i]!);
  if (record) rec.bestTime = levelTime;
  rec.bestCoins = Math.max(rec.bestCoins, coins);
  save.levels[def.id] = rec;
  writeSave(save);
  stats.score = score;
  pendingResult = { stars: [...stars], coins, totalCoins: def.coins.length, time: levelTime, score, record, last: levelIndex === LEVELS.length - 1 };
}

let pendingResult: Parameters<Ui["showComplete"]>[0] | null = null;

function controls() {
  if (state === "title") {
    if (ui.ready && input.pressed("action")) void playLevel(Math.max(0, LEVELS.findIndex((l) => !save.levels[l.id]?.done)));
    return;
  }
  if (state === "paused") {
    if (input.pressed("pause")) resumeGame();
    return;
  }
  if (state === "over" || state === "complete") {
    if (input.pressed("restart")) void playLevel(levelIndex);
    return;
  }
  if ((state === "playing" || state === "intro") && input.pressed("pause")) pauseGame();
  if (state === "playing" && input.pressed("restart")) void playLevel(levelIndex);
}

const move = new Vector3();
const center = new Vector3();

function play(dt: number) {
  if (!level) return;
  levelTime += dt;
  const stick = input.stick();
  const a = yaw();
  const fx0 = -Math.sin(a);
  const fz0 = -Math.cos(a);
  const rx = Math.cos(a);
  const rz = -Math.sin(a);
  move.set(rx * stick.x + fx0 * stick.y, 0, rz * stick.x + fz0 * stick.y);
  if (move.lengthSq() > 1) move.normalize();
  player.update(dt, move.x, move.z, input.pressed("action") || input.pressed("up"), input.held("action") || input.held("up"), false);

  const p = player.position;
  center.copy(p).setY(p.y + 0.8);
  const w = CONFIG.world;
  for (const c of level.coins) {
    if (!c.taken && c.position.distanceTo(center) < w.coinRadius) {
      level.takeCoin(c);
      coins++;
      sound.coin();
      fx.pickup(c.position);
      rings.emit(c.position, { radius: 0.9, seconds: 0.3 });
      const streak = coinStreak.hit();
      bonus += CONFIG.score.coin * (coinStreak.multiplier - 1);
      pops.pop(streak >= 5 ? `+${CONFIG.score.coin * coinStreak.multiplier} x${coinStreak.multiplier}` : `+${CONFIG.score.coin}`, c.position, { size: streak >= 5 ? 28 : 22, seconds: 0.7, rise: 50 });
      if (coinStreak.milestone) sound.combo(streak / 5);
    }
  }
  for (const s of level.stars) {
    if (!s.taken && s.position.distanceTo(center) < w.starRadius) {
      level.takeStar(s);
      stars[s.index] = true;
      sound.star();
      fx.starBurst(s.position);
      director.punch(0.4);
      rings.emit(s.position, { radius: 3.2, seconds: 0.55 });
      hitStop.trigger(0.06, 0.2);
      pops.pop(`+${CONFIG.score.star}`, s.position, { crit: true });
      ui.toast(`${THEME.words.star.slice(0, -1)} ${stars.filter(Boolean).length}/3`);
    }
  }
  for (const cp of level.checkpoints) {
    if (!cp.active && Math.hypot(cp.position.x - p.x, cp.position.z - p.z) < w.checkpointRadius && Math.abs(cp.position.y - p.y) < 2) {
      level.activate(cp);
      respawn.copy(cp.position).add(new Vector3(0, 0.2, 0));
      sound.checkpoint();
      fx.activate(cp.position);
      ui.toast("Checkpoint!");
    }
  }
  for (const sp of level.springs) {
    if (Math.hypot(sp.position.x - p.x, sp.position.z - p.z) < w.springRadius && p.y > sp.position.y - 0.3 && p.y < sp.position.y + 1 && player.velocity.y <= 0.5) {
      player.bounce(CONFIG.player.springSpeed);
      sp.squash = 1;
      sound.spring();
      fx.jump(sp.position);
      director.kick(6);
    }
  }
  for (const h of level.hazards) {
    if (Math.hypot(h.x - p.x, h.z - p.z) < w.hazardRadius && Math.abs(h.y - p.y) < 0.7) hurt(h);
  }
  for (const e of enemies.list) {
    if (!e.alive) continue;
    const dist = Math.hypot(e.position.x - p.x, e.position.z - p.z);
    if (dist > CONFIG.enemy.radius + CONFIG.player.radius) continue;
    const dy = p.y - e.position.y;
    if (player.velocity.y < 0 && dy > CONFIG.enemy.height * CONFIG.enemy.stompWindow) {
      enemies.stomp(e);
      stomps++;
      stompChain++;
      player.bounce(CONFIG.player.stompBounce);
      sound.stomp();
      fx.stomp(e.position);
      director.shake(0.2);
      hitStop.trigger(CONFIG.feel.hitStopStomp, 0.04);
      rings.emit(e.position, { radius: 1.8, seconds: 0.35, flat: true, color: THEME.particles.poof });
      const points = CONFIG.score.stomp * stompChain;
      bonus += points - CONFIG.score.stomp;
      pops.pop(stompChain > 1 ? `Stomp x${stompChain} +${points}` : `+${points}`, { x: e.position.x, y: e.position.y + 1.2, z: e.position.z }, { crit: stompChain > 1 });
      if (stompChain > 1) sound.combo(stompChain + 2);
    } else if (dy < CONFIG.enemy.height) hurt(e.position);
  }
  if (p.y < w.killY && state === "playing") fell();
  if (state === "playing" && p.distanceTo(level.goal) < w.goalRadius) complete();
  coinStreak.update(dt);
  if (player.grounded) {
    stompChain = 0;
    const speed = Math.hypot(player.velocity.x, player.velocity.z);
    if (speed > 3) fx.run(p, speed, dt);
  }
}

function carry() {
  if (!level || !player.grounded) return;
  const p = player.position;
  for (const m of level.movers) {
    const top = m.position.y;
    if (Math.abs(p.x - m.position.x) < m.half.x + 0.2 && Math.abs(p.z - m.position.z) < m.half.z + 0.2 && Math.abs(p.y - top) < 0.3) {
      player.carry(m.delta);
      break;
    }
  }
}

game.onUpdate((dt) => {
  if (hitStop.active || state === "playing") game.timeScale = hitStop.update(game.rawDelta);
  mobile.frame(game.rawDelta);
  pops.update(game.rawDelta);
  rings.update(game.rawDelta);
  if (restartClock && state === "playing") {
    stats.data.restartMs = restartClock();
    stats.data.restartFrames = stats.frames - restartFrame;
    restartClock = null;
  }
  world.update(dt);
  controls();
  time += dt;

  if (state === "playing") play(dt);
  else if (state === "intro") {
    stateTimer -= game.rawDelta;
    player.update(dt, 0, 0, false, false, true);
    if (stateTimer <= 0) state = "playing";
  } else if (player) {
    player.update(dt, 0, 0, false, false, true);
  }
  if (state === "dying") {
    stateTimer -= game.rawDelta;
    if (stateTimer <= 0) {
      state = "over";
      ui.showGameOver();
    }
  }
  if (state === "complete") {
    stateTimer -= game.rawDelta;
    if (stateTimer <= 0 && pendingResult) {
      ui.showComplete(pendingResult);
      pendingResult = null;
      if (THEME.skins.some((s) => s.stars === totalStars(save))) ui.toast("New character unlocked!");
    }
  }
  input.endFrame();

  level?.update(dt);
  enemies.update(dt, time);
  if (physics) physics.step(dt);
  carry();
  player?.placeShadow();
  fx.update(dt);
  if (player) world.follow(player.position);
  director.update();

  if (player && level) {
    ui.updateHud(Math.max(0, player.hearts), CONFIG.player.hearts, coins, level.coins.length, levelTime, stars);
  }
  stats.state = state === "playing" || state === "intro" || state === "dying" ? "playing" : state === "paused" ? "paused" : state === "over" ? "over" : state === "complete" ? "won" : state === "loading" ? "boot" : "title";
  if (state === "playing") stats.score = coins * CONFIG.score.coin + stars.filter(Boolean).length * CONFIG.score.star + stomps * CONFIG.score.stomp + bonus;
  stats.data.level = levelIndex + 1;
  stats.data.coins = coins;
  stats.data.stars = stars.filter(Boolean).length;
  stats.data.hearts = player?.hearts ?? 0;
  stats.data.grounded = player?.grounded ?? false;
  stats.data.y = player ? Math.round(player.position.y * 10) / 10 : 0;
  stats.data.enemies = enemies.list.filter((e) => e.alive).length;
  stats.data.drawCalls = world.drawCalls();
});

game.start();
void boot();
