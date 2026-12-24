import { CircleGeometry, DirectionalLight, Group, HemisphereLight, Mesh, MeshStandardMaterial, RingGeometry, SphereGeometry, Vector3, type Bone } from "three";

import { AnimationController, addSky, cloneModel, createRenderPipeline, Hud, makeGridTexture, procedural, telemetry, tuneShadows, ui } from "../../src/kit";
import { exampleGame, showcaseLabel } from "../shared";
import { makeMannequin } from "./mannequin";

const game = exampleGame({ fov: 42 });
const key = new DirectionalLight("#fff4e0", 2.2);
game.scene.add(key, key.target, new HemisphereLight("#d8ecff", "#3d4a5c", 0.45));
addSky(game, { elevation: 18, azimuth: 120, clouds: 0.25, sunLight: key, envIntensity: 0.7 });
tuneShadows(key, game, { radius: 12 });
createRenderPipeline(game, { grade: "cinematic", bloom: { strength: 0.4 }, ssao: true, vignette: 0.32 });
const theme = ui.theme("glass");
const hud = new Hud(theme.hud);
const stateStat = hud.stat("state", "State", "idle");
const speedStat = hud.stat("speed", "Speed", "0.0 m/s");

// Stage: a round plaza with a glowing track ring.
const floor = new Mesh(new CircleGeometry(16, 64), new MeshStandardMaterial({ map: makeGridTexture("#8d9bb8", "#6f7f9f", 4, 8), roughness: 0.9 }));
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
const track = new Mesh(new RingGeometry(4.6, 5.4, 96), new MeshStandardMaterial({ color: "#1f2a44", emissive: "#3cc8ff", emissiveIntensity: 0.6, roughness: 0.4 }));
track.rotation.x = -Math.PI / 2;
track.position.y = 0.01;
track.receiveShadow = true;
game.scene.add(floor, track);

// Hero: speed cycles 0 -> 6 -> 0 m/s around the ring; locomotion blends idle/walk/run.
const hero = makeMannequin({ shirt: "#ff6b4a", pants: "#2d3a5a", skin: "#f0c8a0", shoes: "#f5f5f5" });
const heroRoot = new Group();
heroRoot.add(hero.mesh);
game.scene.add(heroRoot);
const anim = new AnimationController(hero.mesh, hero.clips, {
  states: { idle: "Idle", walk: "Walk", run: "Run", jump: { clip: "Jump", loop: false }, wave: { clip: "Wave", loop: false } },
});
anim.locomotion([["idle", 0], ["walk", 1.6], ["run", 5]]);
const head = hero.mesh.skeleton.getBoneByName("head") as Bone;

// A crowd of clones (shared geometry, own skeletons), each at its own pace.
const crowd: { root: Group; anim: AnimationController; speed: number; angle: number; radius: number }[] = [];
for (let i = 0; i < 8; i++) {
  const root = new Group();
  const model = cloneModel(hero.mesh);
  const tintShirt = ["#d8ffe8", "#fff3c8", "#eadcff", "#d6ecff"][i % 4]!;
  model.material = (model.material as MeshStandardMaterial).clone();
  (model.material as MeshStandardMaterial).color.set(tintShirt);
  root.add(model);
  game.scene.add(root);
  const a = new AnimationController(model, hero.clips, { states: { idle: "Idle", walk: "Walk", run: "Run" } });
  a.locomotion([["idle", 0], ["walk", 1.6], ["run", 5]]);
  crowd.push({ root, anim: a, speed: [0, 1.2, 2.2, 3.5, 5, 6][i % 6]!, angle: (i / 8) * Math.PI * 2, radius: 9 + (i % 2) * 1.6 });
}

// The orb the hero's head tracks.
const orb = new Mesh(new SphereGeometry(0.18, 24, 16), new MeshStandardMaterial({ color: "#ffffff", emissive: "#ffcf5a", emissiveIntensity: 4 }));
game.scene.add(orb);

let angle = 0;
let lastWave = 0;
let lastJump = 3;
const params = new URLSearchParams(location.search);
const fixedSpeed = params.has("speed") ? Number(params.get("speed")) : null;
const warp = Number(params.get("warp")) || 0;
let simTime = 0;
const camTarget = new Vector3();

function tick(dt: number) {
  simTime += dt;
  const t = simTime;
  const speed = fixedSpeed ?? Math.max(0, Math.sin(t * 0.35 - Math.PI / 2) * 3.4 + 2.6);
  anim.setSpeed(anim.busy ? 0 : speed);
  if (t - lastWave > 9 && speed < 0.4) {
    lastWave = t;
    anim.oneShot("wave");
  }
  if (t - lastJump > 7 && speed > 3) {
    lastJump = t;
    anim.oneShot("jump");
  }
  const s = anim.busy && anim.current === "wave" ? 0 : speed;
  angle += (s / 5) * dt;
  heroRoot.position.set(Math.sin(angle) * 5, 0, Math.cos(angle) * 5);
  heroRoot.rotation.y = angle + Math.PI / 2;
  anim.update(dt);
  orb.position.set(Math.sin(t * 0.9) * 3, 2.2 + Math.sin(t * 1.7) * 0.6, Math.cos(t * 0.9) * 3);
  procedural.lookAt(head, orb.position, dt, 6, 0.9);
  for (const c of crowd) {
    c.angle -= (c.speed / c.radius) * dt;
    c.root.position.set(Math.sin(c.angle) * c.radius, 0, Math.cos(c.angle) * c.radius);
    c.root.rotation.y = c.angle - Math.PI / 2;
    c.anim.setSpeed(c.speed);
    c.anim.update(dt);
  }
  camTarget.lerp(heroRoot.position, 1 - Math.exp(-3 * dt));
  game.camera.position.set(camTarget.x * 0.6 + 9, 4.2, camTarget.z * 0.6 + 9);
  game.camera.lookAt(camTarget.x, 1.1, camTarget.z);
  stateStat.set(anim.current);
  speedStat.set(`${s.toFixed(1)} m/s`);
  const tm = telemetry();
  tm.state = "playing";
  tm.data.state = anim.current;
  tm.data.idle = Math.round(anim.weight("idle") * 100) / 100;
  tm.data.walk = Math.round(anim.weight("walk") * 100) / 100;
  tm.data.run = Math.round(anim.weight("run") * 100) / 100;
}

game.onUpdate((dt) => {
  for (let i = 0; i < Math.max(1, warp); i++) tick(warp ? 1 / 60 : dt);
});
showcaseLabel(game, "Animation", () => [`idle ${anim.weight("idle").toFixed(2)} · walk ${anim.weight("walk").toFixed(2)} · run ${anim.weight("run").toFixed(2)}`, `${crowd.length + 1} skinned characters`]);
game.start();
