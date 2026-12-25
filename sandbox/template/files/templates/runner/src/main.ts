import { Vector3 } from "three";

import { Combo, createGame, FloatingText, HitStop, Input, isTouchDevice, onTap, preloadModels, setupMobile, Shockwaves, stopwatch, telemetry } from "./kit";
import { Chaser } from "./game/chaser";
import { Coins } from "./game/coins";
import { CONFIG, LANE_X, type PowerupKind } from "./game/config";
import { Fx } from "./game/fx";
import { createHook } from "./game/hook";
import { Missions } from "./game/missions";
import { safeModel, tintModel } from "./game/models";
import { Obstacles, type Obstacle } from "./game/obstacles";
import { Player } from "./game/player";
import { Powerups } from "./game/powerups";
import { loadSave, syncSave, writeSave } from "./game/save";
import { Sound } from "./game/sound";
import { THEME } from "./game/theme";
import { themeModels } from "./game/theme-models";
import { Track } from "./game/track";
import { BOARD_PRICE, MAGNET_MAX, magnetPrice, Ui } from "./game/ui";
import { createWorld } from "./game/world";

type State = "loading" | "title" | "playing" | "paused" | "resuming" | "dying" | "over";

const touch = isTouchDevice();
const game = createGame({ fov: CONFIG.camera.fov, shadows: false, maxPixelRatio: touch ? CONFIG.quality.maxPixelRatioTouch : CONFIG.quality.maxPixelRatioDesktop });
const world = createWorld(game);
const input = new Input();
input.bind("board", ["KeyB", "ShiftLeft", "ShiftRight"]);
const save = loadSave();
const missions = new Missions(save);
const sound = new Sound();
const stats = telemetry();

const track = new Track(game.scene);
const obstacles = new Obstacles(game.scene);
const coins = new Coins(game.scene);
const powerups = new Powerups(game.scene);
const player = new Player(game.scene);
const chaser = new Chaser(game.scene, game.camera);
const fx = new Fx(game.scene, game.camera);
const hitStop = new HitStop();
const combo = new Combo(CONFIG.feel.comboWindow, CONFIG.feel.comboStep);
const pops = new FloatingText(game.camera, { size: 30, color: THEME.ui.coin });
const rings = new Shockwaves(game.scene, game.camera, THEME.particles.coin, 10);
let resumeLeft = 0;
let restartClock: (() => number) | null = null;
let restartFrame = 0;

let state: State = "loading";
let speed: number = CONFIG.speed.start;
let score = 0;
let runCoins = 0;
let startZ = 0;
let dyingTimer = 0;
let deathReason = "";
let titleTime = 0;
let toPlay = 0;
const power: Record<PowerupKind, number> = { magnet: 0, jetpack: 0, multiplier: 0 };
let board = 0;
let jetCoinsUntil = 0;
let runTime = 0;
const dodged = new WeakSet<Obstacle>();
const rand = Math.random;

const distance = () => startZ - player.position.z;
const multiplier = () => missions.multiplier * (power.multiplier > 0 ? 2 : 1);
const magnetDuration = () => CONFIG.powerups.durations.magnet + save.magnetLevel * 2;

const ui = new Ui(
  save,
  {
    start: () => startRun(),
    pause: () => pauseGame(),
    resume: () => resumeGame(),
    restart: () => startRun(),
    home: () => goHome(),
    buySkin: (id) => {
      const skin = THEME.skins.find((s) => s.id === id);
      if (!skin || save.owned.includes(id) || save.coins < skin.price) return;
      save.coins -= skin.price;
      save.owned.push(id);
      sound.reward();
      equip(id);
    },
    equipSkin: (id) => equip(id),
    buyBoard: () => {
      if (save.coins < BOARD_PRICE) return;
      save.coins -= BOARD_PRICE;
      save.boards++;
      sound.reward();
      writeSave(save);
    },
    buyMagnet: () => {
      const price = magnetPrice(save.magnetLevel);
      if (save.magnetLevel >= MAGNET_MAX || save.coins < price) return;
      save.coins -= price;
      save.magnetLevel++;
      sound.reward();
      writeSave(save);
    },
    toggleMute: () => sound.toggleMute(),
    click: () => sound.click(),
  },
  () => missions.list(),
);

missions.onComplete = (m) => {
  ui.toast(`Mission done: +${m.reward}`);
  sound.reward();
};
missions.onSetComplete = (level) => ui.toast(`Multiplier up: x${level + 1}`);

const hook = createHook({
  scene: game.scene,
  camera: game.camera,
  player,
  obstacles,
  coins,
  fx,
  sound,
  ui,
  world,
  speed: () => speed,
  setSpeed: (v) => {
    speed = Math.max(0, Math.min(CONFIG.speed.max, v));
  },
  addScore: (points) => {
    score += points * multiplier();
  },
  runTime: () => runTime,
  distance: () => distance(),
  rand,
});

const mobile = setupMobile({
  orientation: "both",
  renderer: game.renderer,
  maxPixelRatio: touch ? CONFIG.quality.maxPixelRatioTouch : CONFIG.quality.maxPixelRatioDesktop,
  onPause: () => {
    if (state === "playing") pauseGame();
  },
});

async function equip(id: string) {
  if (!THEME.skins.some((s) => s.id === id)) return;
  save.skin = id;
  writeSave(save);
  await wear(id);
}

async function wear(id: string) {
  const skin = THEME.skins.find((s) => s.id === id);
  if (!skin) return;
  const model = await safeModel(skin.model, { height: THEME.player.height });
  tintModel(model.scene, skin.tint);
  player.setModel(model);
  if (state === "title") player.animator?.play("idle", { fade: 0.2 });
}

async function boot() {
  const skin = THEME.skins.find((s) => s.id === save.skin) ?? THEME.skins[0];
  const others = new Set(THEME.skins.map((s) => s.model));
  if (skin) others.delete(skin.model);
  await preloadModels(themeModels().filter((id) => !others.has(id))).catch(() => undefined);
  await Promise.all([track.build(game.quality), obstacles.build(), coins.build()]);
  const [runner, guard] = await Promise.all([
    safeModel(skin?.model ?? THEME.player.model, { height: THEME.player.height }),
    safeModel(THEME.chaser.model, { height: THEME.chaser.height }),
  ]);
  tintModel(runner.scene, skin?.tint);
  player.setModel(runner);
  chaser.setModel(guard);
  coins.onCollect = (at) => {
    runCoins++;
    sound.coin();
    fx.coin(at);
    const streak = combo.hit();
    if (combo.milestone) {
      const bonus = streak * 5;
      score += bonus * multiplier();
      pops.pop(`${streak} streak +${bonus}`, { x: at.x, y: at.y + 0.6, z: at.z }, { crit: streak >= CONFIG.feel.comboStep * 3 });
      rings.emit(at, { radius: 1.6, seconds: 0.4 });
      sound.combo(streak);
      ui.bumpCoins();
    }
    hook.coin?.(at);
    if (runCoins % 10 === 0) missions.add("coins", 10);
  };
  powerups.onPickup = (kind, at) => activate(kind, at);
  obstacles.onRow = (row) => {
    coins.layRow(row, obstacles, rand);
    const free = row.lanes.flatMap((k, lane) => (k === "free" ? [lane] : []));
    powerups.maybeSpawn(row.z, free, distance() + (player.position.z - row.z), rand);
  };
  player.onBufferedJump = () => sound.jump();
  player.onLand = (fall) => {
    if (state !== "playing") return;
    sound.land();
    fx.land(player.position, fall);
    if (fall > 12) fx.shake(0.35);
  };
  setupTitle();
  ui.setReady();
}

function setupTitle() {
  state = "title";
  startZ = 0;
  player.reset(0);
  player.animator?.play("idle", { fade: 0.2 });
  obstacles.reset(0, 42);
  coins.reset();
  powerups.reset();
  track.reset(0);
  chaser.hide();
  ui.clearPowers();
  ui.showTitle();
  sound.stopMusic();
  sound.jetpack(false);
}

function startRun() {
  if (state === "loading") return;
  restartClock = state === "title" ? null : stopwatch();
  restartFrame = stats.frames;
  sound.click();
  const fromTitle = state === "title";
  startZ = 0;
  runTime = 0;
  speed = CONFIG.speed.start;
  score = 0;
  runCoins = 0;
  power.magnet = power.jetpack = power.multiplier = 0;
  board = 0;
  game.timeScale = 1;
  hitStop.clear();
  combo.reset();
  pops.clear();
  resumeLeft = 0;
  game.paused = false;
  player.reset(0);
  obstacles.reset(0);
  coins.reset();
  powerups.reset();
  track.reset(0);
  chaser.start(player.position.x);
  ui.clearPowers();
  ui.showHud();
  missions.startRun();
  if (fromTitle) toPlay = 1;
  else fx.snap(player.position, game.camera.aspect);
  state = "playing";
  if (restartClock) stats.data.restartWorkMs = restartClock();
  sound.startMusic();
  hook.start?.();
}

function pauseGame() {
  if (state !== "playing" && state !== "resuming") return;
  state = "paused";
  game.paused = true;
  sound.stopMusic();
  sound.jetpack(false);
  ui.showPause();
}

window.addEventListener("keydown", (e) => {
  if (state !== "paused" || e.repeat || (e.code !== "Escape" && e.code !== "KeyP")) return;
  resumeGame();
  input.endFrame();
});

function resumeGame() {
  if (state !== "paused") return;
  state = "resuming";
  game.paused = false;
  resumeLeft = CONFIG.feel.resumeCountdown;
  ui.showHud();
  ui.countdown(Math.ceil((resumeLeft / CONFIG.feel.resumeCountdown) * 3));
}

function finishResume() {
  state = "playing";
  ui.countdown(null);
  sound.startMusic();
  if (power.jetpack > 0) sound.jetpack(true);
}

function goHome() {
  game.paused = false;
  resumeLeft = 0;
  ui.countdown(null);
  setupTitle();
  hook.home?.();
}

function endRun() {
  state = "over";
  const best = score > save.best;
  if (best) save.best = Math.floor(score);
  save.coins += runCoins;
  save.runs++;
  missions.add("coins", runCoins % 10);
  missions.add("score", Math.floor(score), true);
  missions.add("distance", Math.floor(distance()), true);
  writeSave(save);
  hook.end?.(Math.floor(score));
  ui.showOver({ reason: deathReason, score, coins: runCoins, distance: distance(), best });
}

function die(reason: string) {
  if (state !== "playing") return;
  if (hook.crash?.(reason)) return;
  deathReason = reason;
  player.die();
  sound.crash();
  sound.stopMusic();
  sound.jetpack(false);
  world.flash(0.35, THEME.ui.danger);
  fx.shake(0.9);
  hitStop.trigger(CONFIG.feel.hitStopCrash, 0.03);
  combo.reset();
  state = "dying";
  dyingTimer = 1.3;
  if (reason.startsWith("Caught")) chaser.catchPlayer();
}

function activate(kind: PowerupKind, at: Vector3) {
  sound.powerup();
  fx.burst(at, 30);
  rings.emit(at, { radius: 3, seconds: 0.5, color: THEME.powerups[kind].color });
  fx.fovExtra = Math.max(fx.fovExtra, 5);
  hitStop.trigger(0.05, 0.15);
  hook.powerup?.(kind, at);
  missions.add("powerups", 1);
  ui.toast(THEME.powerups[kind].label);
  if (kind === "magnet") power.magnet = magnetDuration();
  else if (kind === "multiplier") power.multiplier = CONFIG.powerups.durations.multiplier;
  else {
    power.jetpack = CONFIG.powerups.durations.jetpack;
    player.jetpack = true;
    player.animator?.play("jump", { fade: 0.2, once: false });
    sound.jetpack(true);
    fx.fovExtra = 6;
    jetCoinsUntil = player.position.z - speed * power.jetpack - 30;
    let lane = player.lane;
    for (let z = player.position.z - 14; z > jetCoinsUntil; z -= CONFIG.coins.spacing * 1.3) {
      if (rand() < 0.08) lane = Math.max(0, Math.min(LANE_X.length - 1, lane + (rand() < 0.5 ? -1 : 1)));
      coins.add(LANE_X[lane]!, CONFIG.powerups.jetpackHeight + 0.6, z);
    }
  }
}

function startBoard() {
  if (state !== "playing" || board > 0 || save.boards <= 0) return;
  save.boards--;
  writeSave(save);
  board = CONFIG.board.duration;
  player.setBoard(true);
  sound.powerup();
  ui.toast(THEME.words.board);
}

function saveByBoard(): boolean {
  if (board <= 0) return false;
  board = 0;
  player.setBoard(false);
  player.grace = CONFIG.board.graceAfterBreak;
  sound.boardBreak();
  fx.shake(0.5);
  hitStop.trigger(CONFIG.feel.hitStopStumble, 0.05);
  world.flash(0.25, THEME.board.glow);
  ui.setPower("board", 0, 1);
  return true;
}

let lastTap = 0;
onTap(window, () => {
  const now = performance.now();
  if (now - lastTap < 320) startBoard();
  lastTap = now;
});

function controls() {
  const swipe = input.swiped();
  if (state === "title") {
    if (ui.ready && (input.pressed("action") || input.pressed("up"))) startRun();
    return;
  }
  if (state === "over") {
    if (input.pressed("restart") || input.pressed("action")) startRun();
    return;
  }
  if (state === "paused") {
    if (input.pressed("pause")) resumeGame();
    return;
  }
  if (state === "resuming") {
    if (input.pressed("pause")) pauseGame();
    return;
  }
  if (state !== "playing") return;
  if (input.pressed("pause")) return pauseGame();
  if (input.pressed("board")) startBoard();
  if (input.pressed("left") || swipe === "left") {
    if (player.move(-1)) sound.whoosh();
  }
  if (input.pressed("right") || swipe === "right") {
    if (player.move(1)) sound.whoosh();
  }
  if (input.pressed("up") || input.pressed("action") || swipe === "up") {
    if (player.jump()) sound.jump();
  }
  if (input.pressed("down") || swipe === "down") {
    if (player.roll()) sound.roll();
  }
}

const look = new Vector3();
const titleCam = new Vector3();
const runCam = new Vector3();

game.onUpdate((rawDt, elapsed) => {
  game.timeScale = hitStop.update(game.rawDelta);
  const dt = rawDt;
  mobile.frame(game.rawDelta);
  pops.update(game.rawDelta);
  rings.update(game.rawDelta);
  controls();
  input.endFrame();

  if (state === "title" || state === "loading") {
    titleTime += dt;
    const a = Math.sin(titleTime * 0.25) * 0.35 - 0.35;
    const p = player.position;
    titleCam.set(p.x + Math.sin(a) * 4.6, 1.9, p.z - Math.cos(a) * 4.6);
    game.camera.position.copy(titleCam);
    const wide = game.camera.aspect > 1.1;
    look.set(p.x + (wide ? Math.cos(a) * 1.6 : 0), wide ? 1.3 : 1.1, p.z + (wide ? Math.sin(a) * 1.6 : 0));
    game.camera.lookAt(look);
    player.update(dt, 0, () => 0);
    track.update(player.position.z, dt);
    world.follow(player.position, elapsed);
    world.update(dt);
    stats.state = state === "loading" ? "boot" : "title";
    return;
  }

  if (state === "playing") {
    speed = Math.min(CONFIG.speed.max, speed + CONFIG.speed.accel * dt);
    const speedFactor = (speed - CONFIG.speed.start) / (CONFIG.speed.max - CONFIG.speed.start);
    const runSpeed = speed * (player.hasBoard ? 1.05 : 1);
    player.update(dt, runSpeed, (x, z) => obstacles.groundAt(x, z));
    obstacles.update(dt, player.position.z, distance(), speedFactor);
    for (const ob of obstacles.active) if (ob.speed > 0) coins.clearInside(LANE_X[ob.lane]!, ob.front, ob.back);

    if (!player.jetpack && player.grace <= 0) {
      const hit = obstacles.hitTest(player.position.x, player.position.y, player.position.z, player.height, player.prevZ);
      if (hit) {
        hit.ob.spent = true;
        if (hit.fromFront) {
          if (!saveByBoard()) die(hit.ob.kind === "moving" || hit.ob.kind === "train" ? "Crashed!" : "Wiped out!");
        } else {
          sound.stumble();
          fx.shake(0.45);
          world.flash(0.15, THEME.ui.danger);
          hitStop.trigger(CONFIG.feel.hitStopStumble, 0.05);
          combo.reset();
          player.bounceBack();
          if (board > 0) {
            saveByBoard();
          } else if (chaser.stumble()) {
            die(`Caught by ${THEME.words.chaser}!`);
          } else {
            player.animator?.play("hit", { fade: 0.05, timeScale: 1.6 });
          }
        }
      }
    }
    for (const ob of obstacles.active) {
      if (!ob.spent && !dodged.has(ob) && ob.back > player.position.z + 0.5 && Math.abs(LANE_X[ob.lane]! - player.position.x) < CONFIG.laneWidth * 1.5) {
        dodged.add(ob);
        missions.add("dodges", 1);
      }
    }

    for (const kind of Object.keys(power) as PowerupKind[]) {
      if (power[kind] <= 0) continue;
      power[kind] -= dt;
      const total = kind === "magnet" ? magnetDuration() : CONFIG.powerups.durations[kind];
      ui.setPower(kind, power[kind], total);
      if (power[kind] <= 0 && kind === "jetpack") {
        player.jetpack = false;
        player.grace = 1;
        sound.jetpack(false);
      }
    }
    if (player.jetpack) fx.thrust(player.position);
    if (board > 0) {
      board -= dt;
      ui.setPower("board", board, CONFIG.board.duration);
      if (board <= 0) player.setBoard(false);
    }

    runTime += dt;
    combo.update(dt);
    ui.setCombo(combo.count >= 3 ? combo.count : 0, combo.live);
    if (restartClock) {
      stats.data.restartMs = restartClock();
      stats.data.restartFrames = stats.frames - restartFrame;
      restartClock = null;
    }
    hook.update?.(dt);
    score += speed * dt * CONFIG.score.perMeter * multiplier();
    coins.update(dt, player.position, power.magnet > 0, player.position.z);
    powerups.update(dt, player.position, player.height);
    missions.add("jumps", player.jumps, true);
    missions.add("rolls", player.rolls, true);
    ui.updateHud(score, runCoins, multiplier());
    if (state === "playing" && player.position.y < -5) die("Fell!");
  } else if (state === "resuming") {
    resumeLeft -= game.rawDelta;
    ui.countdown(Math.max(1, Math.ceil((resumeLeft / CONFIG.feel.resumeCountdown) * 3)));
    if (resumeLeft <= 0) finishResume();
  } else if (state === "dying") {
    dyingTimer -= dt;
    player.update(dt, 0, (x, z) => obstacles.groundAt(x, z));
    if (dyingTimer <= 0) endRun();
  } else if (state === "over") {
    player.update(dt, 0, (x, z) => obstacles.groundAt(x, z));
  }

  const p = player.position;
  chaser.update(dt, p.x, p.y, p.z, state === "playing" ? speed : 0, obstacles.groundAt(chaser.root.position.x, chaser.root.position.z));
  track.update(p.z, dt);
  fx.update(dt, p, state === "playing" ? speed : 0, game.camera.aspect, state === "playing", player.jetpack);
  if (toPlay > 0) {
    toPlay = Math.max(0, toPlay - dt / 0.8);
    const k = toPlay * toPlay * (3 - 2 * toPlay);
    runCam.copy(game.camera.position);
    game.camera.position.lerpVectors(runCam, titleCam, k);
    look.set(p.x, 1.1, p.z);
    if (k > 0.01) game.camera.lookAt(look.lerp(new Vector3(p.x * 0.6, CONFIG.camera.lookHeight, p.z - CONFIG.camera.lookAhead), 1 - k));
  }
  world.follow(p, elapsed);
  world.update(dt);

  stats.state = state === "dying" || state === "resuming" ? "playing" : state;
  stats.score = Math.floor(score);
  stats.data.coins = runCoins;
  stats.data.distance = Math.floor(distance());
  stats.data.speed = Math.round(speed * 10) / 10;
  stats.data.drawCalls = world.drawCalls();
  stats.data.obstacles = obstacles.active.length;
  stats.data.chaserScreen = Math.round(chaser.screen * 100) / 100;
});

game.start();
const booted = boot();
void syncSave(save).then(async (changed) => {
  if (!changed) return;
  missions.reload();
  await booted;
  if (state !== "title") return;
  await wear(save.skin);
  ui.showTitle();
});
