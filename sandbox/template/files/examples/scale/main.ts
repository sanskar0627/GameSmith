import {
  BoxGeometry,
  ConeGeometry,
  CylinderGeometry,
  DirectionalLight,
  DodecahedronGeometry,
  Fog,
  Group,
  HemisphereLight,
  IcosahedronGeometry,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  SphereGeometry,
  TorusGeometry,
} from "three";

import { addSky, batchMeshes, cellSeed, ChunkManager, createRenderPipeline, InstancedPool, makeLOD, range, rng, telemetry, tuneShadows } from "../../src/kit";
import { exampleGame, showcaseLabel } from "../shared";

/**
 * Endless forest road: the world streams in 40 m chunks ahead of the camera.
 * Trees and coins are instanced pools (one draw call each), each chunk's
 * rocks are batched, and lanterns switch detail by distance.
 */
const params = new URLSearchParams(location.search);
const game = exampleGame({ fov: 60, far: 260 });
const key = new DirectionalLight("#fff0d8", 2.3);
game.scene.add(key, key.target, new HemisphereLight("#bfe0ff", "#3b5a2f", 0.5));
addSky(game, { elevation: 14, azimuth: 160, clouds: 0.45, sunLight: key, envIntensity: 0.7 });
game.scene.fog = new Fog("#e9d7c0", 60, 220);
const shadows = tuneShadows(key, game, { radius: 40 });
createRenderPipeline(game, { grade: "golden", bloom: { strength: 0.4 }, vignette: 0.3 });

const SIZE = 40;
const TREES_PER_CHUNK = 70;
const COINS_PER_CHUNK = 12;
const RADIUS = 6; // chunks ahead and behind

const trunkMat = new MeshStandardMaterial({ color: "#6b4a32", roughness: 0.9 });
const leafMat = new MeshStandardMaterial({ color: "#ffffff", roughness: 0.8, flatShading: true });
const trees = new InstancedPool(new ConeGeometry(1.6, 4.2, 7).translate(0, 3.6, 0), leafMat, TREES_PER_CHUNK * (RADIUS * 2 + 3));
const trunks = new InstancedPool(new CylinderGeometry(0.22, 0.3, 1.6, 6).translate(0, 0.8, 0), trunkMat, TREES_PER_CHUNK * (RADIUS * 2 + 3));
const coins = new InstancedPool(new TorusGeometry(0.42, 0.14, 10, 24), new MeshStandardMaterial({ color: "#ffcf3a", metalness: 1, roughness: 0.25, emissive: "#5a3a00", emissiveIntensity: 0.6 }), COINS_PER_CHUNK * (RADIUS * 2 + 3), { shadows: false });
game.scene.add(trunks.mesh, trees.mesh, coins.mesh);

const groundMat = new MeshStandardMaterial({ color: "#6f9a4c", roughness: 1 });
const roadMat = new MeshStandardMaterial({ color: "#3a3a44", roughness: 0.85 });
const lineMat = new MeshStandardMaterial({ color: "#f4f1e8", roughness: 0.6 });
const rockMat = new MeshStandardMaterial({ color: "#ffffff", roughness: 0.85, flatShading: true });
// Only their colours are read: batchMeshes turns them into per-instance colours.
const rockTints = ["#9a9488", "#b3aa98", "#7f7a70"].map((color) => new MeshStandardMaterial({ color }));
const rockGeos = [new DodecahedronGeometry(0.7, 0), new IcosahedronGeometry(0.6, 0), new BoxGeometry(1, 0.7, 0.9)];
const lanternHi = new SphereGeometry(0.35, 24, 16);
const lanternLo = new BoxGeometry(0.5, 0.5, 0.5);
const lanternMat = new MeshStandardMaterial({ color: "#2a1a10", emissive: "#ffb347", emissiveIntensity: 2.2 });
const groundGeo = new PlaneGeometry(SIZE, SIZE).rotateX(-Math.PI / 2);
const roadGeo = new PlaneGeometry(8, SIZE).rotateX(-Math.PI / 2);
const lineGeo = new PlaneGeometry(0.25, 3).rotateX(-Math.PI / 2);

type Chunk = { trees: number[]; coins: { id: number; x: number; y: number; z: number }[] };
const world = new ChunkManager<Chunk>(game.scene, {
  size: SIZE,
  radius: [0, RADIUS],
  budget: 2,
  build(cx, cz, group) {
    const rand = rng(cellSeed(cx, cz));
    const ground = new Mesh(groundGeo, groundMat);
    ground.position.set(0, 0, SIZE / 2);
    ground.receiveShadow = true;
    const road = new Mesh(roadGeo, roadMat);
    road.position.set(0, 0.02, SIZE / 2);
    road.receiveShadow = true;
    group.add(ground, road);
    for (let i = 0; i < 6; i++) {
      const line = new Mesh(lineGeo, lineMat);
      line.position.set(0, 0.03, i * (SIZE / 6) + 2);
      group.add(line);
    }
    // One batched draw for all rocks of the chunk.
    const rocks: Mesh[] = [];
    for (let i = 0; i < 14; i++) {
      const side = rand() < 0.5 ? -1 : 1;
      const m = new Mesh(rockGeos[i % rockGeos.length]!, rockTints[i % 3]!);
      m.position.set(cx * SIZE + side * range(rand, 5, 16), range(rand, 0.1, 0.3), cz * SIZE + rand() * SIZE);
      m.rotation.set(rand() * 3, rand() * 3, rand() * 3);
      m.scale.setScalar(range(rand, 0.5, 1.6));
      rocks.push(m);
    }
    const batch = batchMeshes(rocks, rockMat);
    batch.position.set(-cx * SIZE, 0, -cz * SIZE); // instance matrices are world space
    group.add(batch);
    // Lanterns along the road: detailed up close, a cube far away.
    for (let z = 5; z < SIZE; z += 20)
      for (const side of [-1, 1]) {
        const lod = makeLOD([[new Mesh(lanternHi, lanternMat), 0], [new Mesh(lanternLo, lanternMat), 45]]);
        lod.position.set(side * 4.8, 2.2, z);
        const post = new Mesh(new CylinderGeometry(0.06, 0.08, 2.2, 6), trunkMat);
        post.position.set(side * 4.8, 1.1, z);
        group.add(lod, post);
      }
    const data: Chunk = { trees: [], coins: [] };
    for (let i = 0; i < TREES_PER_CHUNK; i++) {
      const side = rand() < 0.5 ? -1 : 1;
      const x = cx * SIZE + side * range(rand, 6, 19);
      const z = cz * SIZE + rand() * SIZE;
      const s = range(rand, 0.7, 1.5);
      const hue = ["#3f7d3a", "#4c8f3e", "#2f6b36", "#5a9a45", "#6e8f3a"][Math.floor(rand() * 5)]!;
      const yaw = rand() * 6;
      const id = trees.spawn({ position: { x, y: 0, z }, rotation: yaw, scale: s, color: hue });
      trunks.spawn({ position: { x, y: 0, z }, rotation: yaw, scale: s });
      if (id >= 0) data.trees.push(id);
    }
    const lane = [-2.6, 0, 2.6][Math.floor(rand() * 3)]!;
    for (let i = 0; i < COINS_PER_CHUNK; i++) {
      const p = { x: lane, y: 1.1, z: cz * SIZE + 4 + i * 2.6 };
      const id = coins.spawn({ position: p });
      if (id >= 0) data.coins.push({ id, ...p });
    }
    return data;
  },
  dispose(data) {
    // Trees and trunks are spawned in step, so the ids match.
    for (const id of data.trees) {
      trees.release(id);
      trunks.release(id);
    }
    for (const c of data.coins) coins.release(c.id);
  },
});

const rider = new Group();
const warp = Number(params.get("warp")) || 0;
let z = 0;
let simTime = 0;
function tick(dt: number) {
  simTime += dt;
  z += 22 * dt;
  rider.position.set(Math.sin(simTime * 0.5) * 2, 0, z);
  world.update(rider.position);
  shadows.follow(rider.position);
  for (const chunk of world.chunks.values())
    for (const c of chunk.data.coins) coins.set(c.id, { position: c, rotation: simTime * 3 + c.z });
  game.camera.position.set(rider.position.x * 0.6, 3.6, z - 8);
  game.camera.lookAt(rider.position.x * 0.4, 2, z + 14);
}
game.onUpdate((dt) => {
  for (let i = 0; i < Math.max(1, warp); i++) tick(warp ? 1 / 60 : dt);
  trees.update();
  trunks.update();
  coins.update();
  const tm = telemetry();
  tm.state = "playing";
  tm.data.chunks = world.chunks.size;
  tm.data.trees = trees.count;
  tm.data.coins = coins.count;
  tm.data.z = Math.round(z);
});
showcaseLabel(game, "Scale", () => [`${world.chunks.size} chunks · ${trees.count} trees · ${coins.count} coins`, `instanced + batched rocks + lantern LOD`]);
game.start();
