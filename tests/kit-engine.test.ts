import { existsSync } from "node:fs";

import { beforeAll, describe, expect, it } from "vitest";

/**
 * Engine-layer kit modules (Rapier physics, animation, scale helpers). They
 * import three and Rapier from the sandbox template's own node_modules, so
 * they run where the template is installed (`npm ci` in sandbox/template/files).
 */
const templateInstalled = existsSync("sandbox/template/files/node_modules/@dimforge/rapier3d-compat") && existsSync("sandbox/template/files/node_modules/three");

describe.skipIf(!templateInstalled)("kit physics3d (Rapier)", { timeout: 60_000 }, () => {
  // Vitest transforms Rapier's 4 MB module (inlined WASM) on first import: slow on a busy machine.
  beforeAll(async () => {
    await (await import("@/sandbox/template/files/src/kit/physics3d")).loadRapier();
  }, 300_000);

  it("drops a box onto the ground, reports the hit and interpolates the mesh", async () => {
    const THREE = await import("../sandbox/template/files/node_modules/three/build/three.module.js");
    const { createPhysics } = await import("@/sandbox/template/files/src/kit/physics3d");
    const physics = await createPhysics({ gravity: { x: 0, y: -20, z: 0 } });
    const ground = physics.add(null, { type: "fixed", shape: { box: [10, 0.5, 10] }, position: { x: 0, y: -0.5, z: 0 } });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
    mesh.position.set(0, 5, 0);
    let hits = 0;
    const crate = physics.add(mesh, { shape: { fit: "box" }, onCollide: (other, started) => { if (started && other === ground) hits++; } });
    for (let i = 0; i < 180; i++) physics.step(1 / 60);
    expect(mesh.position.y).toBeCloseTo(0.5, 1);
    expect(hits).toBe(1);
    expect(crate.velocity().length()).toBeLessThan(0.05);
    const hit = physics.raycast({ x: 0, y: 10, z: 0 }, { x: 0, y: -1, z: 0 });
    expect(hit?.body).toBe(crate);
    expect(hit?.point.y).toBeCloseTo(1, 2);
    expect(hit?.normal.y).toBeCloseTo(1, 2);
    expect(physics.raycast({ x: 0, y: 10, z: 0 }, { x: 0, y: -1, z: 0 }, 100, crate)?.body).toBe(ground);
    expect(physics.overlaps({ sphere: 0.3 }, { x: 0, y: 0.5, z: 0 })).toContain(crate);
    expect(physics.shapeCast({ sphere: 0.25 }, { x: -5, y: 0.5, z: 0 }, { x: 1, y: 0, z: 0 }, 20)?.body).toBe(crate);
    physics.dispose();
  });

  it("walks a character up a slope and a step, snaps down, and jumps", async () => {
    const THREE = await import("../sandbox/template/files/node_modules/three/build/three.module.js");
    const { createPhysics } = await import("@/sandbox/template/files/src/kit/physics3d");
    const physics = await createPhysics();
    physics.add(null, { type: "fixed", shape: { box: [50, 0.5, 50] }, position: { x: 0, y: -0.5, z: 0 } });
    // A 0.3 m step from x = 3 to 7.
    physics.add(null, { type: "fixed", shape: { box: [2, 0.15, 5] }, position: { x: 5, y: 0.15, z: 0 } });
    const hero = new THREE.Object3D();
    let landed = 0;
    const ch = physics.character(hero, { position: { x: 0, y: 0, z: 0 } });
    ch.onLand = () => landed++;
    for (let i = 0; i < 30; i++) physics.step(1 / 60);
    expect(ch.grounded).toBe(true);
    expect(hero.position.y).toBeCloseTo(0, 1);
    for (let i = 0; i < 60; i++) {
      ch.move(1, 0);
      physics.step(1 / 60);
    }
    expect(hero.position.x).toBeGreaterThan(4);
    expect(hero.position.x).toBeLessThan(6.5);
    expect(hero.position.y).toBeCloseTo(0.3, 1);
    // Off the far edge: snaps back down to the floor.
    for (let i = 0; i < 40; i++) {
      ch.move(1, 0);
      physics.step(1 / 60);
    }
    expect(hero.position.x).toBeGreaterThan(7.5);
    expect(hero.position.y).toBeCloseTo(0, 1);
    ch.move(0, 0);
    for (let i = 0; i < 30; i++) physics.step(1 / 60);
    const before = landed;
    ch.jump();
    let peak = 0;
    for (let i = 0; i < 90; i++) {
      physics.step(1 / 60);
      peak = Math.max(peak, hero.position.y);
    }
    expect(peak).toBeGreaterThan(1.5);
    expect(ch.grounded).toBe(true);
    expect(landed).toBe(before + 1);
    physics.dispose();
  });

  it("lays heightfields out as documented: heights[(rows + 1) * col + row]", async () => {
    const { createPhysics } = await import("@/sandbox/template/files/src/kit/physics3d");
    const physics = await createPhysics();
    const rows = 4;
    const cols = 4;
    const heights = new Float32Array((rows + 1) * (cols + 1));
    // Raise the last column (largest x) to height 1.
    for (let r = 0; r <= rows; r++) heights[(rows + 1) * cols + r] = 1;
    physics.add(null, { type: "fixed", shape: { heightfield: { heights, rows, cols, size: [8, 2, 8] } } });
    const high = physics.raycast({ x: 3.9, y: 10, z: 0.5 }, { x: 0, y: -1, z: 0 });
    const low = physics.raycast({ x: -3.9, y: 10, z: 0.5 }, { x: 0, y: -1, z: 0 });
    expect(high?.point.y).toBeCloseTo(1.9, 1);
    expect(low?.point.y).toBeCloseTo(0, 1);
    physics.dispose();
  });
});

const T = "../sandbox/template/files/node_modules/three/build/three.module.js";

describe.skipIf(!templateInstalled)("kit animation", () => {
  async function rig() {
    const THREE = await import(T);
    const root = new THREE.Object3D();
    const hips = new THREE.Bone();
    hips.name = "hips";
    root.add(hips);
    const track = (name: string, v: number) => new THREE.NumberKeyframeTrack(`hips.scale[x]`, [0, 1], [v, v]);
    const clips = [
      new THREE.AnimationClip("Idle", 1, [track("idle", 1)]),
      new THREE.AnimationClip("Walk", 1, [track("walk", 2), new THREE.VectorKeyframeTrack("hips.position", [0, 1], [0, 1, 0, 3, 1.2, 5])]),
      new THREE.AnimationClip("Run", 1, [track("run", 3)]),
      new THREE.AnimationClip("Attack", 0.5, [track("attack", 4)]),
    ];
    return { THREE, root, hips, clips };
  }

  it("crossfades between states and blends locomotion by speed", async () => {
    const { AnimationController } = await import("@/sandbox/template/files/src/kit/animation");
    const { root, clips } = await rig();
    const anim = new AnimationController(root, clips, { states: { idle: "idle", walk: "walk", run: "run", attack: { clip: "attack", loop: false } }, fade: 0.2 });
    expect(anim.current).toBe("idle");
    expect(anim.weight("idle")).toBe(1);
    anim.play("walk");
    anim.update(0.1);
    expect(anim.weight("walk")).toBeCloseTo(0.5, 2);
    expect(anim.weight("idle")).toBeCloseTo(0.5, 2);
    anim.update(0.2);
    expect(anim.weight("walk")).toBe(1);
    expect(anim.weight("idle")).toBe(0);
    anim.locomotion([["idle", 0], ["walk", 2], ["run", 6]]);
    anim.setSpeed(4);
    for (let i = 0; i < 30; i++) anim.update(1 / 30);
    expect(anim.weight("walk")).toBeCloseTo(0.5, 2);
    expect(anim.weight("run")).toBeCloseTo(0.5, 2);
    expect(anim.weight("idle")).toBe(0);
  });

  it("plays a one-shot and returns to locomotion", async () => {
    const { AnimationController } = await import("@/sandbox/template/files/src/kit/animation");
    const { root, clips } = await rig();
    const anim = new AnimationController(root, clips, { states: { idle: "Idle", walk: "Walk", attack: { clip: "Attack", loop: false } } });
    anim.locomotion([["idle", 0], ["walk", 2]]);
    let done = 0;
    anim.oneShot("attack", { onDone: () => done++ });
    expect(anim.busy).toBe(true);
    for (let i = 0; i < 40; i++) anim.update(1 / 30);
    expect(done).toBe(1);
    expect(anim.busy).toBe(false);
    expect(anim.weight("idle")).toBe(1);
    expect(anim.weight("attack")).toBe(0);
  });

  it("strips horizontal root motion but keeps the bob", async () => {
    const { stripRootMotion } = await import("@/sandbox/template/files/src/kit/animation");
    const { clips } = await rig();
    const walk = stripRootMotion(clips[1]!.clone());
    const pos = walk.tracks.find((t) => t.name === "hips.position")!;
    [0, 1, 0, 0, 1.2, 0].forEach((v, i) => expect(pos.values[i]).toBeCloseTo(v, 5));
  });
});

describe.skipIf(!templateInstalled)("kit scale", () => {
  it("streams nearest chunks first within budget and drops far ones", async () => {
    const THREE = await import(T);
    const { ChunkManager, cellSeed } = await import("@/sandbox/template/files/src/kit/scale");
    const scene = new THREE.Scene();
    const built: string[] = [];
    let disposed = 0;
    const chunks = new ChunkManager(scene, { size: 10, radius: [0, 2], budget: 2, build: (cx, cz) => built.push(`${cx},${cz}`), dispose: () => disposed++ });
    chunks.update({ x: 5, z: 5 });
    expect(built[0]).toBe("0,0");
    expect(built).toHaveLength(2);
    for (let i = 0; i < 5; i++) chunks.update({ x: 5, z: 5 });
    expect(chunks.chunks.size).toBe(5);
    expect(scene.children).toHaveLength(5);
    for (let i = 0; i < 5; i++) chunks.update({ x: 5, z: 105 });
    expect(disposed).toBe(5);
    expect([...chunks.chunks.values()].every((c) => c.cz >= 8)).toBe(true);
    expect(cellSeed(3, 4)).toBe(cellSeed(3, 4));
    expect(cellSeed(3, 4)).not.toBe(cellSeed(4, 3));
  });

  it("recycles instanced pool slots and hides released ones", async () => {
    const THREE = await import(T);
    const { InstancedPool } = await import("@/sandbox/template/files/src/kit/scale");
    const pool = new InstancedPool(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 2);
    const a = pool.spawn({ position: { x: 1, y: 2, z: 3 }, color: "#ff0000" });
    const b = pool.spawn({ position: { x: 0, y: 0, z: 0 } });
    expect(pool.spawn({ position: { x: 0, y: 0, z: 0 } })).toBe(-1);
    expect(pool.position(a).toArray()).toEqual([1, 2, 3]);
    pool.release(a);
    expect(pool.count).toBe(1);
    const m = new THREE.Matrix4();
    pool.mesh.getMatrixAt(a, m);
    expect(new THREE.Vector3().setFromMatrixScale(m).length()).toBe(0);
    expect(pool.spawn({ position: { x: 5, y: 0, z: 0 } })).toBe(a);
    pool.update();
    expect(pool.mesh.count).toBe(2);
    expect(b).toBe(1);
  });
});

describe.skipIf(!templateInstalled)("kit batching", () => {
  it("batches indexed and non-indexed geometries with per-instance colours", async () => {
    const THREE = await import(T);
    const { batchMeshes } = await import("@/sandbox/template/files/src/kit/scale");
    const group = new THREE.Group();
    const a = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ color: "#ff0000" }));
    const b = new THREE.Mesh(new THREE.DodecahedronGeometry(), new THREE.MeshStandardMaterial({ color: "#00ff00" }));
    b.position.set(3, 0, 0);
    group.add(a, b);
    const batch = batchMeshes([a, b], new THREE.MeshStandardMaterial());
    expect(group.children).toHaveLength(0);
    const m = new THREE.Matrix4();
    batch.getMatrixAt(1, m);
    expect(new THREE.Vector3().setFromMatrixPosition(m).x).toBe(3);
    const c = new THREE.Color();
    batch.getColorAt(1, c);
    expect(c.g).toBe(1);
  }, 60_000);
});
