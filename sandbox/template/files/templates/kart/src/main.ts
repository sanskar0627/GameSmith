import { Color, Mesh, Object3D, Vector3 } from "three";

import { CameraDirector, Combo, createGame, FloatingText, FollowCamera, HitStop, Input, isTouchDevice, preloadModels, setupMobile, Shockwaves, stopwatch, telemetry, type Model } from "./kit";
import { Driver } from "./game/ai";
import { CONFIG, KART_COUNT } from "./game/config";
import { Fx } from "./game/fx";
import { Kart, type Controls } from "./game/kart";
import { formatTime, pointAt, rankStandings } from "./game/layout";
import { safeModel, tintModel } from "./game/models";
import { loadSave, writeSave } from "./game/save";
import { Scenery } from "./game/scenery";
import { Sound } from "./game/sound";
import { THEME, type Racer } from "./game/theme";
import { themeModels } from "./game/theme-models";
import { Track } from "./game/track";
import { Ui, type ResultRow } from "./game/ui";
import { createWorld } from "./game/world";

type State = "loading" | "title" | "countdown" | "racing" | "finished" | "results" | "paused";

const touch = isTouchDevice();
const pixelRatio = touch ? CONFIG.quality.maxPixelRatioTouch : CONFIG.quality.maxPixelRatioDesktop;
const game = createGame({ fov: CONFIG.camera.fov, shadows: true, maxPixelRatio: pixelRatio });
const world = createWorld(game);
const input = new Input();
input.bind("drift", ["Space", "ShiftLeft", "ShiftRight", "KeyX"]);
input.bind("brake", ["ArrowDown", "KeyS"]);
const save = loadSave();
const sound = new Sound();
const stats = telemetry();
const track = new Track(game.scene);
const layout = track.layout;
const scenery = new Scenery(game.scene, layout, track.wallLateral);
const fx = new Fx(game.scene);
const hitStop = new HitStop();
const pops = new FloatingText(game.camera, { size: 28, color: THEME.particles.spark });
const rings = new Shockwaves(game.scene, game.camera, THEME.particles.boost, 8);
const driftChain = new Combo(CONFIG.feel.chainWindow, 1, 9);
let restartClock: (() => number) | null = null;
let restartFrame = 0;
let lastPosition = 0;
const BOOST_WORDS = ["", "Boost!", "Super boost!", "Ultra boost!"];

const roster: Racer[] = [THEME.player, ...THEME.rivals];
let karts: Kart[] = [];
let drivers: Driver[] = [];
let player!: Kart;
let autopilot: Driver | null = null;
const models = new Map<string, Model>();

let state: State = "loading";
let resumeTo: State = "racing";
let countdown = 0;
let lastCount = 0;
let raceTime = 0;
let finishTimer = 0;
let throttleAt = -1;
let lastLapToast = 0;
const playerControls: Controls = { steer: 0, throttle: 0, brake: 0, drift: false };

const rig = new FollowCamera(game.camera, new Object3D(), { relative: true, damping: CONFIG.camera.damping, lookAhead: 0.12, lookHeight: CONFIG.camera.lookHeight });
const director = new CameraDirector(game, { follow: rig, blend: 1.1 });

const ui = new Ui(save, {
  start: () => startRace(),
  pause: () => pauseGame(),
  resume: () => resumeGame(),
  restart: () => startRace(),
  home: () => goHome(),
  nextRacer: (dir) => cycleRacer(dir),
  toggleMute: () => sound.toggleMute(),
  muted: () => sound.muted,
  click: () => sound.click(),
});

const mobile = setupMobile({
  orientation: "both",
  renderer: game.renderer,
  maxPixelRatio: pixelRatio,
  onPause: () => {
    if (state === "racing" || state === "countdown") pauseGame();
  },
});

function cameraOffset() {
  const c = CONFIG.camera;
  const portrait = game.camera.aspect < 1;
  const pull = portrait ? c.portraitPullback * (1 - game.camera.aspect) * 1.5 : 0;
  const raise = portrait ? c.portraitRaise * (1 - game.camera.aspect) * 1.5 : 0;
  return new Vector3(0, c.height + raise, -(c.distance + pull));
}

game.onResize(() => {
  rig.offset.copy(cameraOffset());
});

function selectedRacer(): Racer {
  return roster.find((r) => r.id === save.racer) ?? THEME.player;
}

async function kartModel(racer: Racer): Promise<Model> {
  const key = `${racer.model}|${racer.tint ?? ""}`;
  const cached = models.get(key);
  if (cached) return { ...cached, scene: cached.scene.clone() };
  const model = await safeModel(racer.model, { height: THEME.kartHeight });
  tintModel(model.scene, racer.tint ?? new Color("#ffffff").lerp(new Color(racer.color), THEME.colorStrength).getStyle());
  model.scene.traverse((o) => {
    if ((o as Mesh).isMesh) o.castShadow = true;
  });
  models.set(key, model);
  return { ...model, scene: model.scene.clone() };
}

async function buildField() {
  for (const k of karts) game.scene.remove(k.root);
  const me = selectedRacer();
  const rivals = roster.filter((r) => r.id !== me.id).slice(0, CONFIG.rivals);
  karts = [];
  drivers = [];
  for (const [i, racer] of rivals.entries()) {
    const kart = new Kart(game.scene, racer, false);
    karts.push(kart);
    drivers.push(new Driver(kart, CONFIG.ai.skill[i % CONFIG.ai.skill.length]!, CONFIG.ai.laneOffsets[i % CONFIG.ai.laneOffsets.length]!));
  }
  player = new Kart(game.scene, me, true);
  karts.push(player);
  autopilot = new Driver(player, 0.92, 0);
  const loaded = await Promise.all(karts.map((k) => kartModel(k.racer)));
  karts.forEach((k, i) => k.setModel(loaded[i]!));
  for (const k of karts) wireEvents(k);
  rig.target = player.root;
  rig.offset.copy(cameraOffset());
  gridUp();
}

function wireEvents(kart: Kart) {
  kart.events = {
    wall: (k, impact) => {
      fx.wall(k.position);
      if (k.isPlayer) {
        sound.wall(impact);
        director.shake(Math.min(0.55, impact * 0.025));
        if (impact > CONFIG.feel.hitStopImpact) hitStop.trigger(Math.min(0.09, impact * 0.004), 0.08);
        driftChain.reset();
      }
    },
    driftLevel: (k, level) => {
      if (k.isPlayer) sound.driftLevel(level);
    },
    miniTurbo: (k, level) => {
      fx.miniTurbo(k, level);
      if (k.isPlayer) {
        sound.miniTurbo(level);
        director.kick(CONFIG.camera.boostKick * (0.5 + level * 0.25));
        rings.emit({ x: k.position.x, y: k.position.y + 0.3, z: k.position.z }, { radius: 2 + level, seconds: 0.45, flat: true, color: THEME.particles.drift[Math.min(2, level - 1)] });
        const chain = driftChain.hit();
        const label = chain > 1 ? `${BOOST_WORDS[level]} x${chain}` : BOOST_WORDS[level]!;
        pops.pop(label, { x: k.position.x, y: k.position.y + 1.4, z: k.position.z }, { crit: level >= 3 || chain >= 3 });
        if (chain > 1) sound.combo(chain);
      }
    },
    pad: (k) => {
      fx.pad(k);
      if (k.isPlayer) {
        sound.pad();
        director.kick(CONFIG.camera.boostKick);
        world.flash(0.12);
        rings.emit({ x: k.position.x, y: k.position.y + 0.2, z: k.position.z }, { radius: 3, seconds: 0.4, flat: true, color: THEME.track.padGlow });
      }
    },
    lap: (k) => onLap(k),
  };
}

function gridUp() {
  const g = CONFIG.grid;
  karts.forEach((kart, slot) => {
    const row = Math.floor(slot / 2);
    const lane = slot % 2 ? 1 : -1;
    const s = layout.length - g.behindLine - row * g.rowGap;
    const [x, z] = pointAt(layout, s, lane * g.laneGap * 0.5);
    const i = Math.floor((s / layout.length) * layout.count) % layout.count;
    kart.place(x, z, Math.atan2(layout.tx[i]!, layout.tz[i]!), layout);
  });
  raceTime = 0;
  fx.clearSkids();
}

async function cycleRacer(dir: number) {
  if (state !== "title") return;
  sound.click();
  const i = roster.findIndex((r) => r.id === save.racer);
  save.racer = roster[(i + dir + roster.length) % roster.length]!.id;
  writeSave(save);
  ui.setRacer(selectedRacer());
  await buildField();
  director.orbit(player.root, { ...CONFIG.camera.titleOrbit, blend: 0.4 });
}

async function boot() {
  await preloadModels(themeModels()).catch(() => undefined);
  track.build();
  await scenery.build(game.quality);
  await buildField();
  ui.setRacer(selectedRacer());
  setupTitle();
  ui.setReady();
}

function setupTitle() {
  state = "title";
  game.paused = false;
  gridUp();
  director.orbit(player.root, CONFIG.camera.titleOrbit);
  ui.showTitle();
  ui.wrongWay(false);
  sound.stopMusic();
  sound.engineOff();
}

function startRace() {
  if (state === "loading") return;
  restartClock = state === "title" ? null : stopwatch();
  restartFrame = stats.frames;
  sound.click();
  hitStop.clear();
  game.timeScale = 1;
  pops.clear();
  driftChain.reset();
  lastPosition = 0;
  game.paused = false;
  gridUp();
  ui.resetHud();
  ui.showHud();
  ui.wrongWay(false);
  director.follow(1.6);
  rig.offset.copy(cameraOffset());
  state = "countdown";
  if (restartClock) stats.data.restartWorkMs = restartClock();
  countdown = CONFIG.countdown + 0.6;
  lastCount = 0;
  throttleAt = -1;
  sound.engineOn();
  sound.stopMusic();
}

function pauseGame() {
  if (state !== "racing" && state !== "countdown") return;
  resumeTo = state;
  state = "paused";
  game.paused = true;
  sound.stopMusic();
  sound.engineOff();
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
  if (state === "racing") sound.startMusic();
  sound.engineOn();
  ui.showHud();
}

function goHome() {
  setupTitle();
}

function onLap(kart: Kart) {
  const lapTime = raceTime - kart.lapStart;
  kart.lapTimes.push(lapTime);
  kart.lapStart = raceTime;
  if (kart.laps >= CONFIG.laps && kart.finishedAt === null) {
    kart.finishedAt = raceTime;
    if (kart.isPlayer) finishRace();
    return;
  }
  if (!kart.isPlayer) return;
  sound.lap();
  if (kart.laps === CONFIG.laps - 1) {
    sound.finalLap();
    ui.toast("Final lap!");
  } else if (raceTime - lastLapToast > 2) {
    ui.toast(`${THEME.words.lap} ${kart.laps + 1}  ${formatTime(lapTime)}`);
  }
  lastLapToast = raceTime;
}

function standings() {
  return rankStandings(
    karts.map((k) => ({ id: k.racer.id, laps: k.laps, s: k.s, finishedAt: k.finishedAt, kart: k })),
    layout.length,
  );
}

function finishRace() {
  state = "finished";
  finishTimer = 2.6;
  const place = standings().findIndex((r) => r.kart === player) + 1;
  sound.finish(place <= 3);
  sound.stopMusic();
  fx.celebrate(player.position);
  director.orbit(player.root, { radius: 7, height: 2.6, speed: 0.45, blend: 1.2 });
  director.slowMo(0.35, 0.8);
  ui.toast(place === 1 ? "Victory!" : `${place}${place === 2 ? "nd" : place === 3 ? "rd" : "th"} place`);
}

function showResults() {
  state = "results";
  sound.engineOff();
  const avg = (k: Kart) => (raceTime > 1 ? Math.max(8, k.distance(layout.length) / raceTime) : 20);
  const rows: ResultRow[] = standings().map((r) => {
    const k = r.kart;
    const left = CONFIG.laps * layout.length - k.distance(layout.length);
    const time = k.finishedAt ?? raceTime + Math.max(0, left) / avg(k);
    return { name: k.isPlayer ? `${k.name} (you)` : k.name, color: k.racer.color, time, player: k.isPlayer };
  });
  rows.sort((a, b) => (a.time ?? 1e9) - (b.time ?? 1e9));
  const place = rows.findIndex((r) => r.player) + 1;
  const total = player.finishedAt ?? raceTime;
  const bestLap = player.lapTimes.length ? Math.min(...player.lapTimes) : null;
  const record = save.bestRace === null || total < save.bestRace;
  save.races++;
  if (place === 1) save.wins++;
  if (place <= 3) save.podiums++;
  if (record) save.bestRace = total;
  if (bestLap !== null && (save.bestLap === null || bestLap < save.bestLap)) save.bestLap = bestLap;
  writeSave(save);
  ui.showResults(place, rows, bestLap, record);
}

function readPlayerControls(): Controls {
  const t = ui.touch;
  const left = input.held("left") || t.left;
  const right = input.held("right") || t.right;
  const stick = input.stick();
  let steer = (right ? 1 : 0) - (left ? 1 : 0);
  if (Math.abs(stick.x) > 0.2 && steer === 0) steer = stick.x;
  playerControls.steer = steer;
  const brake = input.held("brake") || t.brake;
  playerControls.brake = brake ? 1 : 0;
  playerControls.throttle = brake ? 0 : 1;
  playerControls.drift = input.held("drift") || t.drift;
  return playerControls;
}

function controls() {
  if (state === "title") {
    if (ui.ready && (input.pressed("action") || input.pressed("up"))) startRace();
    if (input.pressed("left")) void cycleRacer(-1);
    if (input.pressed("right")) void cycleRacer(1);
    return;
  }
  if (state === "results") {
    if (input.pressed("restart") || input.pressed("action")) startRace();
    return;
  }
  if (state === "paused") {
    if (input.pressed("pause")) resumeGame();
    return;
  }
  if ((state === "racing" || state === "countdown") && input.pressed("pause")) pauseGame();
  if (state === "racing" && input.pressed("restart")) startRace();
}

function race(dt: number, racing: boolean) {
  const leader = player.distance(layout.length);
  for (const d of drivers) {
    d.update(dt, layout, track.half, d.kart.distance(layout.length) - leader, racing);
    d.kart.update(dt, d.controls, layout, track.half, track.wallLateral, track.pads);
  }
  let c: Controls = { steer: 0, throttle: 0, brake: 1, drift: false };
  if ((state === "finished" || state === "results") && autopilot) {
    autopilot.update(dt, layout, track.half, 0, true);
    c = autopilot.controls;
  } else if (racing) c = readPlayerControls();
  player.speedFactor = 1;
  player.update(dt, c, layout, track.half, track.wallLateral, track.pads);
  for (let i = 0; i < karts.length; i++) for (let j = i + 1; j < karts.length; j++) {
    if (karts[i]!.push(karts[j]!) && (karts[i]!.isPlayer || karts[j]!.isPlayer)) {
      sound.bump();
      director.shake(0.12);
      hitStop.trigger(0.035, 0.2);
    }
  }
  for (const k of karts) {
    k.sync(0);
    fx.kart(k, dt, k.isPlayer);
  }
}

game.onUpdate((dt) => {
  game.timeScale = hitStop.update(game.rawDelta);
  mobile.frame(game.rawDelta);
  pops.update(game.rawDelta);
  rings.update(game.rawDelta);
  world.update(dt);
  controls();
  input.endFrame();

  if (state === "title" || state === "loading") {
    for (const k of karts) k.sync(dt);
  } else if (state === "countdown") {
    if (restartClock) {
      stats.data.restartMs = restartClock();
      stats.data.restartFrames = stats.frames - restartFrame;
      restartClock = null;
    }
    countdown -= dt;
    const n = Math.ceil(countdown - 0.6);
    if (n !== lastCount && n >= 1 && n <= CONFIG.countdown) {
      lastCount = n;
      ui.countdown(n);
      sound.countdown(false);
    }
    const c = readPlayerControls();
    if (c.brake === 0 && throttleAt < 0 && (input.held("up") || ui.touch.drift || input.held("drift"))) throttleAt = countdown;
    sound.engineSpeed(0.15 + (input.held("up") ? 0.25 : 0));
    race(dt, false);
    ui.updateHud(KART_COUNT, KART_COUNT, 1, 0, 0, 0);
    if (countdown <= 0.6) {
      state = "racing";
      ui.countdown("GO!");
      sound.countdown(true);
      sound.startMusic();
      if (throttleAt >= 0 && throttleAt <= 0.6 + CONFIG.boost.startWindow) {
        player.startBoost(CONFIG.boost.startSeconds);
        ui.toast("Rocket start!");
        director.kick(CONFIG.camera.boostKick);
      }
      for (const k of karts) k.lapStart = 0;
      setTimeout(() => ui.clearCountdown(), 900);
    }
  } else if (state === "racing" || state === "finished") {
    raceTime += dt;
    race(dt, true);
    sound.engineSpeed(Math.abs(player.speed) / (CONFIG.kart.maxSpeed + CONFIG.boost.extraSpeed));
    sound.drift(dt, player.drifting && state === "racing");
    if (state === "racing") {
      const order = standings();
      const position = order.findIndex((r) => r.kart === player) + 1;
      driftChain.update(dt);
      if (lastPosition && position < lastPosition && raceTime > 3) {
        pops.pop(`Overtake! ${position}${position === 1 ? "st" : position === 2 ? "nd" : position === 3 ? "rd" : "th"}`, { x: player.position.x, y: player.position.y + 1.8, z: player.position.z }, { crit: position === 1 });
        sound.combo(6 - position);
      }
      lastPosition = position;
      ui.updateHud(position, KART_COUNT, player.laps + 1, raceTime, Math.abs(player.speed) * 3.6, player.drifting ? player.driftCharge / CONFIG.drift.charge[2] : 0);
      ui.wrongWay(player.wrongWay > 1.2);
      stats.data.position = position;
    } else {
      finishTimer -= game.rawDelta;
      if (finishTimer <= 0) showResults();
    }
  } else if (state === "results") {
    raceTime += dt;
    race(dt, true);
  }

  track.update(dt);
  scenery.update(dt);
  fx.update(dt);
  world.follow(player?.position ?? new Vector3());
  director.update();

  stats.state = state === "racing" || state === "countdown" || state === "finished" ? "playing" : state === "results" ? "over" : state === "loading" ? "boot" : state;
  stats.score = player ? Math.max(0, Math.floor(player.distance(layout.length))) : 0;
  stats.data.lap = player ? Math.max(1, player.laps + 1) : 0;
  stats.data.speed = player ? Math.round(Math.abs(player.speed) * 3.6) : 0;
  stats.data.drift = player?.driftLevel ?? 0;
  stats.data.karts = karts.length;
  stats.data.drawCalls = world.drawCalls();
});

game.start();
void boot();
