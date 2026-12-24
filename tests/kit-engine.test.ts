import { existsSync } from "node:fs";

import { describe, expect, it } from "vitest";

/**
 * Engine-layer kit modules (Rapier physics, animation, scale helpers). They
 * import three and Rapier from the sandbox template's own node_modules, so
 * they run where the template is installed (`npm ci` in sandbox/template/files).
 */
const templateInstalled = existsSync("sandbox/template/files/node_modules/@dimforge/rapier3d-compat") && existsSync("sandbox/template/files/node_modules/three");

describe.skipIf(!templateInstalled)("kit physics3d (Rapier)", () => {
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
