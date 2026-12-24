import {
  BoxGeometry,
  CapsuleGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  Group,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  SphereGeometry,
  Vector3,
} from "three";

import { addSky, createPhysics, createRenderPipeline, FollowCamera, Input, makeGridTexture, procedural, rng, telemetry, tuneShadows, type PhysicsBody } from "../../src/kit";
import { exampleGame, showcaseLabel } from "../shared";

const game = exampleGame({ fov: 50 });
const input = new Input({ touch: { stick: true, buttons: ["action"] } });
const key = new DirectionalLight("#fff1dc", 2.4);
key.target.position.set(0, 0, 0);
game.scene.add(key, key.target, new HemisphereLight("#cfe6ff", "#4a5a3a", 0.35));
addSky(game, { elevation: 28, azimuth: 210, clouds: 0.3, sunLight: key, envIntensity: 0.6 });
const shadows = tuneShadows(key, game, { radius: 22 });
const params = new URLSearchParams(location.search);
createRenderPipeline(game, { grade: "golden", bloom: params.get("bloom") === "0" ? false : { strength: 0.35 }, ssao: params.get("ssao") !== "0", aa: (params.get("aa") as "fxaa" | null) ?? "auto", vignette: 0.3 });

const mat = (color: string, roughness = 0.7, metalness = 0) => new MeshStandardMaterial({ color, roughness, metalness });
const add = <T extends Mesh>(m: T) => {
  m.castShadow = m.receiveShadow = true;
  game.scene.add(m);
  return m;
};

const physics = await createPhysics({ gravity: { x: 0, y: -22, z: 0 } });
let contacts = 0;
physics.onCollision = (_a, _b, started) => {
  if (started) contacts++;
};

// Ground and set pieces.
const ground = add(new Mesh(new BoxGeometry(60, 1, 60), new MeshStandardMaterial({ map: makeGridTexture("#79a85e", "#86b46a", 4, 15), roughness: 0.95 })));
ground.position.y = -0.5;
physics.add(ground, { type: "fixed", shape: { fit: "box" } });
const stone = mat("#c8b69a", 0.85);
for (let i = 0; i < 6; i++) {
  const step = add(new Mesh(new BoxGeometry(3, 0.25 * (i + 1), 0.7), stone));
  step.position.set(-6, (0.25 * (i + 1)) / 2, -2 - i * 0.7);
  physics.add(step, { type: "fixed", shape: { fit: "box" } });
}
const deck = add(new Mesh(new BoxGeometry(5, 0.4, 5), mat("#8fb4c9", 0.6)));
deck.position.set(-6, 1.3, -8.4);
physics.add(deck, { type: "fixed", shape: { fit: "box" } });
// A 22 degree ramp back down to the ground.
const ramp = add(new Mesh(new BoxGeometry(3, 0.3, 4), mat("#e0915a", 0.7)));
ramp.rotation.set(0, Math.PI / 2, 0);
ramp.rotateX(0.38);
ramp.position.set(-3.5 + 2 * Math.cos(0.38), 0.6, -8.4);
physics.add(ramp, { type: "fixed", shape: { box: [1.5, 0.15, 2] } });

// Crate pyramid.
const crateGeo = new BoxGeometry(0.9, 0.9, 0.9);
const crateMats = ["#f2c14e", "#f78154", "#4d9078", "#5fa8d3"].map((c) => mat(c, 0.55));
const rand = rng(3);
for (let row = 0; row < 5; row++)
  for (let i = 0; i < 5 - row; i++) {
    const crate = add(new Mesh(crateGeo, crateMats[Math.floor(rand() * crateMats.length)]!));
    crate.position.set(4 + i * 0.95 - (4 - row) * 0.475, 0.45 + row * 0.92, -4);
    physics.add(crate, { shape: { fit: "box" }, density: 0.6, friction: 0.8 });
  }

// Seesaw on a hinge.
const pivot = add(new Mesh(new CylinderGeometry(0.25, 0.25, 1.4, 20), mat("#555", 0.4, 0.6)));
pivot.rotation.x = Math.PI / 2;
pivot.position.set(5, 0.6, 4);
const pivotBody = physics.add(pivot, { type: "fixed", shape: { box: [0.25, 0.6, 0.7] } });
const plank = add(new Mesh(new BoxGeometry(6, 0.18, 1.2), mat("#a8744f", 0.8)));
plank.position.set(5, 1.0, 4);
const plankBody = physics.add(plank, { shape: { fit: "box" }, density: 0.4 });
physics.joint(pivotBody, plankBody, { type: "hinge", anchorA: { x: 0, y: 0.4, z: 0 }, anchorB: { x: 0, y: 0, z: 0 }, axis: { x: 0, y: 0, z: 1 } });

// Hanging chain of balls on ball joints.
const anchor = add(new Mesh(new SphereGeometry(0.2), mat("#333", 0.3, 0.8)));
anchor.position.set(0, 6, 3);
let prev: PhysicsBody = physics.add(anchor, { type: "fixed", shape: { sphere: 0.2 } });
const linkMat = mat("#e6e6ea", 0.25, 0.9);
for (let i = 1; i <= 8; i++) {
  const link = add(new Mesh(new SphereGeometry(0.22, 20, 14), linkMat));
  link.position.set(i * 0.5, 6, 3);
  const body = physics.add(link, { shape: { sphere: 0.22 }, density: 2, linearDamping: 0.1 });
  physics.joint(prev, body, { type: "ball", anchorA: { x: 0.25, y: 0, z: 0 }, anchorB: { x: -0.25, y: 0, z: 0 } });
  prev = body;
}

// Moving kinematic platform.
const lift = add(new Mesh(new BoxGeometry(2.4, 0.3, 2.4), mat("#7a5cff", 0.4)));
lift.position.set(9, 0.4, -9);
const liftBody = physics.add(lift, { type: "kinematic", shape: { fit: "box" } });

// Balls that rain onto the stack, recycled.
const ballGeo = new SphereGeometry(0.35, 24, 16);
const balls: { body: PhysicsBody; mesh: Mesh }[] = [];
for (let i = 0; i < 12; i++) {
  const mesh = add(new Mesh(ballGeo, mat(new Color().setHSL(rand(), 0.75, 0.55).getStyle(), 0.3)));
  mesh.position.set(0, -50 - i, 0);
  balls.push({ mesh, body: physics.add(mesh, { shape: { sphere: 0.35 }, restitution: 0.55, density: 1.5, ccd: true }) });
}
let nextBall = 0;
let ballTimer = 0;

// Hero: a capsule character with a visor, controlled by the kit character controller.
const hero = new Group();
const bodyMesh = new Mesh(new CapsuleGeometry(0.35, 0.9, 8, 20), mat("#ff5d73", 0.45));
bodyMesh.position.y = 0.8;
bodyMesh.castShadow = true;
const visor = new Mesh(new BoxGeometry(0.5, 0.18, 0.2), new MeshStandardMaterial({ color: "#1d2440", emissive: "#5ff7ff", emissiveIntensity: 1.6, roughness: 0.2 }));
visor.position.set(0, 1.25, 0.28);
hero.add(bodyMesh, visor);
hero.position.set(-2, 0, 4);
game.scene.add(hero);
const ch = physics.character(hero, { radius: 0.35, height: 0.9, speed: 5 });
let landings = 0;
ch.onLand = () => landings++;

// Demo route: stairs up, across the deck, down the ramp, through the crates.
const route = [new Vector3(-6, 0, 0), new Vector3(-6, 0, -6.5), new Vector3(-6, 0, -8.4), new Vector3(1.8, 0, -8.4), new Vector3(4, 0, -1.5), new Vector3(2, 0, 4)];
let waypoint = 0;
let manual = false;
const rig = new FollowCamera(game.camera, hero, { offset: new Vector3(7, 7.5, 11), damping: 3, lookHeight: 0.8 });
const q = new Quaternion();

// ?warp=N runs N fixed sim ticks per frame (fast-forward for slow software-GL screenshots).
const warp = Number(params.get("warp")) || 0;
let maxY = 0;
let simTime = 0;
game.onUpdate((frameDt) => {
  for (let i = 0; i < Math.max(1, warp); i++) tick(warp ? 1 / 60 : frameDt);
  input.endFrame();
});

function tick(dt: number) {
  simTime += dt;
  const t = simTime;
  const stick = input.stick();
  if (stick.lengthSq() > 0.01) manual = true;
  let mx = stick.x;
  let mz = -stick.y;
  if (!manual) {
    const target = route[waypoint]!;
    const dx = target.x - hero.position.x;
    const dz = target.z - hero.position.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.5) waypoint = (waypoint + 1) % route.length;
    mx = dx / Math.max(d, 1e-3);
    mz = dz / Math.max(d, 1e-3);
  }
  ch.move(mx, mz);
  if (input.pressed("action")) ch.jump();
  procedural.face(hero, ch.velocity.x, ch.velocity.z, dt);
  // Lift bobs up and down.
  liftBody.moveTo({ x: 9, y: 0.4 + (Math.sin(t * 0.8) + 1) * 1.2, z: -9 }, q.setFromAxisAngle(new Vector3(0, 1, 0), t * 0.4));
  ballTimer += dt;
  if (ballTimer > 0.6) {
    ballTimer = 0;
    const b = balls[nextBall++ % balls.length]!;
    b.body.teleport({ x: 3.5 + (Math.random() - 0.5) * 3, y: 9, z: -4 + (Math.random() - 0.5) * 1.5 });
    b.body.setVelocity({ x: (Math.random() - 0.5) * 2, y: 0, z: 0 });
  }
  physics.step(dt);
  rig.update(dt);
  shadows.follow(hero.position);
  const tm = telemetry();
  tm.data.grounded = ch.grounded;
  tm.data.heroX = Math.round(hero.position.x * 100) / 100;
  tm.data.heroY = Math.round(hero.position.y * 100) / 100;
  tm.data.heroZ = Math.round(hero.position.z * 100) / 100;
  tm.data.bodies = physics.bodies.size;
  tm.data.contacts = contacts;
  tm.data.landings = landings;
  maxY = Math.max(maxY, hero.position.y);
  tm.data.heroMaxY = Math.round(maxY * 100) / 100;
  tm.state = "playing";
}

showcaseLabel(game, "Rapier physics", () => [`${physics.bodies.size} bodies · ${contacts} contacts`, `hero ${ch.grounded ? "grounded" : "airborne"} y=${hero.position.y.toFixed(2)}`]);
game.start();
