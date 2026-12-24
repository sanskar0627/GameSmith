/**
 * Neon Swarm: twin-stick survival on a synthwave grid. Waves get bigger; tanks show up from wave 2.
 */
import { Color, DirectionalLight, Mesh, MeshStandardMaterial, OctahedronGeometry, Plane, Raycaster, Vector3 } from "three";

import { ARENA, buildArena } from "./game/arena";
import { Bullets } from "./game/bullets";
import { Swarm } from "./game/enemies";
import { T } from "./game/tunables";
import { Bursts, createGame, createPost, GameFlow, Hud, Input, juice, named, overlapsSphere, sfx } from "./kit";

const game = createGame({ background: "#120424", fov: 50 });
const arena = buildArena(game.scene);
const rim = new DirectionalLight("#19e3ff", 1.2);
rim.position.set(-5, 10, -8);
game.scene.add(rim);
createPost(game, { bloom: { strength: 0.9, radius: 0.4, threshold: 0.35 }, vignette: 0.35 });

const input = new Input({ touch: { stick: true, buttons: ["dash"] } });
input.bind("dash", ["Space", "ShiftLeft"]);
const hud = new Hud({ font: "'Courier New', monospace", color: "#19e3ff", shadow: "0 0 8px #ff2fd6", accent: "#ffd23f" });
const score = hud.stat("score", "SCORE", 0);
const waveStat = hud.stat("wave", "WAVE", 1, "right");
const health = hud.bar("health", "#ff2fd6", 180);
const flow = new GameFlow(input, {
  title: "NEON SWARM",
  subtitle: "Survive the waves. Don't let them touch you.",
  controls: ["WASD move", "Mouse aim, hold to fire", "Space dash"],
  theme: { font: "'Courier New', monospace", color: "#19e3ff", accent: "#ffd23f", panel: "rgba(18,4,36,.7)" },
});

const ship = named(new Mesh(new OctahedronGeometry(0.6, 0), new MeshStandardMaterial({ color: T.colors.ship, emissive: T.colors.ship, emissiveIntensity: 2 })), "ship");
ship.scale.set(1, 0.5, 1.4);
ship.position.y = 0.6;
game.scene.add(ship);
const bullets = new Bullets(game.scene);
const swarm = new Swarm(game.scene);
const sparks = new Bursts(game.scene, new Color("#ff5ef1"), 800);

const aim = new Vector3(0, 0, -1);
const ground = new Plane(new Vector3(0, 1, 0), -0.6);
const ray = new Raycaster();
const hit = new Vector3();
let hp = 1;
let points = 0;
let cooldown = 0;
let invuln = 0;
let dash = 0;
let waveBreak = 0;

flow.on("start", () => {
  hp = 1;
  points = 0;
  ship.position.set(0, 0.6, 0);
  swarm.reset();
  swarm.nextWave();
  score.set(0);
  waveStat.set(1);
  health.set(1);
  hud.controls(["WASD move", "Mouse aim + hold to fire", "Space dash"]);
});

game.onUpdate((raw, t) => {
  flow.update();
  const dt = juice.update(raw);
  arena.update(t);
  if (flow.state === "playing") {
    const move = input.stick();
    const speed = dash > 0 ? T.ship.dashSpeed : T.ship.speed;
    ship.position.x = Math.max(-ARENA + 1, Math.min(ARENA - 1, ship.position.x + move.x * speed * dt));
    ship.position.z = Math.max(-ARENA + 1, Math.min(ARENA - 1, ship.position.z - move.y * speed * dt));
    dash = Math.max(0, dash - dt);
    if (input.pressed("dash") && dash <= 0) {
      dash = 0.18;
      sfx.powerup();
    }
    ray.setFromCamera(input.pointer.ndc, game.camera);
    if (ray.ray.intersectPlane(ground, hit)) aim.subVectors(hit, ship.position).setY(0);
    if (aim.lengthSq() > 0.01) ship.rotation.y = Math.atan2(aim.x, aim.z);
    cooldown -= dt;
    if ((input.pointer.down || input.held("action")) && cooldown <= 0) {
      bullets.fire(ship.position, aim.lengthSq() > 0.01 ? aim : new Vector3(0, 0, -1));
      cooldown = T.ship.fireDelay;
      sfx.shoot();
    }
    bullets.update(dt);
    swarm.update(dt, ship.position, t);
    invuln = Math.max(0, invuln - dt);

    for (const e of [...swarm.pool.active]) {
      if (!e.mesh.visible) continue;
      for (const b of bullets.pool.active) {
        if (overlapsSphere(b.mesh.position, 0.2, e.mesh.position, e.radius)) {
          bullets.pool.release(b);
          e.hp--;
          const mat = e.mesh.material as MeshStandardMaterial;
          mat.emissiveIntensity = 4;
          juice.tween(0.08, () => {}, () => (mat.emissiveIntensity = 1.4));
          if (e.hp <= 0) {
            sparks.emit(e.mesh.position, e.kind === "tank" ? 70 : 35, 7);
            juice.shake(e.kind === "tank" ? 0.5 : 0.2);
            juice.hitStop(0.03);
            sfx.explode();
            points += e.kind === "tank" ? 50 : 10;
            score.set(points);
            swarm.pool.release(e);
          } else sfx.hit();
          break;
        }
      }
      if (e.mesh.visible && invuln <= 0 && overlapsSphere(ship.position, 0.6, e.mesh.position, e.radius)) {
        hp -= e.kind === "tank" ? 0.35 : 0.2;
        invuln = T.ship.invulnerable;
        health.set(hp);
        juice.shake(0.7);
        sfx.hit();
        swarm.pool.release(e);
        sparks.emit(ship.position, 50, 6);
        if (hp <= 0) {
          sfx.lose();
          flow.gameOver(`Score ${points} · reached wave ${swarm.wave}`);
        }
      }
    }
    if (swarm.remaining === 0) {
      waveBreak += dt;
      if (waveBreak > T.swarm.waveBreak) {
        waveBreak = 0;
        swarm.nextWave();
        waveStat.set(swarm.wave);
        hud.toast(`WAVE ${swarm.wave}`);
        sfx.powerup();
      }
    }
    ship.visible = invuln <= 0 || Math.floor(t * 20) % 2 === 0;
  }
  sparks.update(dt);
  game.camera.position.set(ship.position.x * 0.6 + aim.x * 0.05, 22, ship.position.z * 0.6 + 14 + aim.z * 0.05);
  game.camera.lookAt(ship.position.x * 0.6, 0, ship.position.z * 0.6);
  // Shake after placing the camera.
  const s = juice.shakeAmount();
  if (s > 0) game.camera.position.x += (Math.random() - 0.5) * s;
  input.endFrame();
});
game.start();
