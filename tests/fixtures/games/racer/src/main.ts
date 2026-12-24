/**
 * Dune Drift: three laps around a sunset desert circuit. Drift to fill the boost, Shift to fire it.
 */
import { Color, Mesh, MeshStandardMaterial, TorusGeometry, Vector3 } from "three";

import { Car } from "./game/car";
import { T } from "./game/tunables";
import { ROAD_HALF, Track } from "./game/track";
import { addLightingRig, Bursts, createGame, createPost, engineTone, FollowCamera, GameFlow, Hud, Input, juice, named, paletteFrom, sfx, Trail } from "./kit";

const LAPS = T.race.laps;
function readBest(): string | null {
  try {
    return localStorage.getItem("dune-best");
  } catch {
    return null;
  }
}
function writeBest(value: string) {
  try {
    localStorage.setItem("dune-best", value);
  } catch {
    return;
  }
}
const palette = paletteFrom({ sky: "#ff9a5a", ground: "#e8b07a", primary: "#2d6a8e", secondary: "#c8553d", accent: "#ffe3a3", glow: "#fff0c9" });
const game = createGame({ background: "#ff9a5a", far: 400 });
const lights = addLightingRig(game.scene, palette, { fog: true });
lights.key.color.set("#ffc58a");
lights.key.position.set(-30, 12, 10);
if (game.scene.fog && "near" in game.scene.fog) {
  game.scene.fog.near = 30;
  game.scene.fog.far = 180;
}
createPost(game, { bloom: { strength: 0.4, radius: 0.5, threshold: 0.75 }, vignette: 0.25 });

const input = new Input({ touch: { stick: true, buttons: ["drift", "boost"] } });
input.bind("drift", ["Space"]);
input.bind("boost", ["ShiftLeft", "ShiftRight"]);
const hud = new Hud({ font: "'Arial Narrow', 'Helvetica Neue', sans-serif", color: "#fff0c9", shadow: "0 2px 0 #7a4a2a", accent: "#ffe3a3" });
const lapStat = hud.stat("lap", "LAP", `1/${LAPS}`);
const timeStat = hud.stat("time", "TIME", "0.00", "right");
const bestStat = hud.stat("best", "BEST", readBest() ?? "--", "right");
const boostBar = hud.bar("boost", "#ffe3a3", 160);
const flow = new GameFlow(input, {
  title: "DUNE DRIFT",
  subtitle: `${LAPS} laps across the dunes. Beat your best time.`,
  controls: ["W / ↑ throttle · S brake", "A D / ← → steer", "Space drift · Shift boost"],
  theme: { font: "'Arial Narrow', sans-serif", color: "#fff0c9", accent: "#ffe3a3", panel: "rgba(122,74,42,.7)" },
});

const track = new Track(game.scene);
const car = new Car(game.scene);
const rig = new FollowCamera(game.camera, car.mesh, { offset: new Vector3(0, 3.2, -7.5), relative: true, damping: 5, lookAhead: 0.1 });
const skid = new Trail(game.scene, T.colors.skid, 60, 0.35, { additive: false, flat: true });
const dust = new Bursts(game.scene, new Color("#f3c99a"), 400);
const gate = named(new Mesh(new TorusGeometry(ROAD_HALF + 0.5, 0.25, 8, 32), new MeshStandardMaterial({ color: T.colors.gate, emissive: T.colors.gate, emissiveIntensity: 1.5 })), "checkpoint-gate");
game.scene.add(gate);
let engine: ReturnType<typeof engineTone> | null = null;
let next = 1;
let lap = 1;
let time = 0;
let countdown = 0;

function placeGate() {
  const p = track.checkpoints[next % track.checkpoints.length]!;
  const t = track.curve.getTangentAt((next % track.checkpoints.length) / track.checkpoints.length);
  gate.position.set(p.x, 2.5, p.z);
  gate.rotation.y = Math.atan2(t.x, t.z);
}

flow.on("start", () => {
  const start = track.curve.getPointAt(0);
  const tan = track.curve.getTangentAt(0);
  car.reset(start, Math.atan2(tan.x, tan.z));
  rig.snap();
  skid.clear();
  next = 1;
  lap = 1;
  time = 0;
  countdown = T.race.countdown;
  lapStat.set(`1/${LAPS}`);
  boostBar.set(0);
  placeGate();
  engine ??= engineTone(55);
  hud.toast("READY");
});

game.onUpdate((raw, t) => {
  flow.update();
  const dt = juice.update(raw);
  gate.rotation.z = t;
  if (flow.state === "playing") {
    if (countdown > 0) {
      const before = Math.ceil(countdown);
      countdown -= dt;
      const after = Math.ceil(countdown);
      if (after !== before) {
        hud.toast(after > 0 ? String(after) : "GO!");
        sfx.click();
      }
    } else {
      time += dt;
      const stick = input.stick();
      const offRoad = track.distance(car.mesh.position) > ROAD_HALF + 0.5;
      car.update(dt, stick.y, -stick.x, input.held("drift"), input.held("boost"), offRoad);
      if (car.boostTime > 0) rig.fovKick = 12;
      engine?.setSpeed(Math.abs(car.speed) / 40);
      if (car.drift > 0.05 || offRoad) {
        if (T.skidMarks) skid.push(car.mesh.position.clone().setY(0.08));
        if (Math.random() < 0.5) dust.emit(car.mesh.position.clone().setY(0.3), 2, 2);
      }
      const cp = track.checkpoints[next % track.checkpoints.length]!;
      if (cp.distanceTo(car.mesh.position) < ROAD_HALF + 2) {
        sfx.coin(next);
        if (next % track.checkpoints.length === 0) {
          if (lap === LAPS) {
            const best = Number(readBest() ?? Infinity);
            if (time < best) {
              writeBest(time.toFixed(2));
              bestStat.set(time.toFixed(2));
            }
            sfx.win();
            engine?.setSpeed(0);
            flow.win(`Finished in ${time.toFixed(2)} s`);
          } else {
            lap++;
            lapStat.set(`${lap}/${LAPS}`);
            hud.toast(lap === LAPS ? "FINAL LAP" : `LAP ${lap}`);
          }
        }
        next++;
        placeGate();
      }
      timeStat.set(time.toFixed(2));
      boostBar.set(car.boost);
    }
  }
  dust.update(dt);
  rig.update(raw);
  input.endFrame();
});
game.start();
