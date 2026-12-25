import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const load = (path: string): Promise<any> => import(/* @vite-ignore */ resolve(path));
const kit = (name: string) => load(`sandbox/template/files/src/kit/${name}.ts`);
const T = "sandbox/template/files/node_modules/three/build/three.module.js";
const installed = existsSync("sandbox/template/files/node_modules/three");

describe.skipIf(!installed)("kit feel helpers", () => {
  it("buffers a press for its window and hands it out once", async () => {
    const { InputBuffer } = await kit("feel");
    const buffer = new InputBuffer(0.15);
    buffer.press("jump");
    buffer.update(0.1);
    expect(buffer.has("jump")).toBe(true);
    expect(buffer.consume("jump")).toBe(true);
    expect(buffer.consume("jump")).toBe(false);
    buffer.press("jump");
    buffer.update(0.2);
    expect(buffer.consume("jump")).toBe(false);
  });

  it("keeps coyote time open just after leaving the ground", async () => {
    const { Coyote } = await kit("feel");
    const coyote = new Coyote(0.1);
    coyote.update(0.016, true);
    coyote.update(0.05, false);
    expect(coyote.ready).toBe(true);
    coyote.update(0.06, false);
    expect(coyote.ready).toBe(false);
    coyote.update(0.016, true);
    coyote.use();
    expect(coyote.ready).toBe(false);
  });

  it("squashes and stretches around the base scale and settles back", async () => {
    const THREE = await load(T);
    const { SquashStretch } = await kit("feel");
    const body = new THREE.Object3D();
    body.scale.set(2, 2, 2);
    const squash = new SquashStretch(body);
    squash.squash(0.3);
    squash.update(1 / 30);
    expect(body.scale.y).toBeLessThan(2);
    expect(body.scale.x).toBeGreaterThan(2);
    const volume = body.scale.x * body.scale.y * body.scale.z;
    expect(volume).toBeCloseTo(8, 0);
    for (let i = 0; i < 240; i++) squash.update(1 / 60);
    expect(body.scale.y).toBeCloseTo(2, 2);
    squash.stretch = 0.1;
    for (let i = 0; i < 240; i++) squash.update(1 / 60);
    expect(body.scale.y).toBeCloseTo(2.2, 2);
  });

  it("freezes time for a hit-stop, then lets go", async () => {
    const { HitStop } = await kit("feel");
    const stop = new HitStop();
    expect(stop.update(1 / 60)).toBe(1);
    stop.trigger(0.05, 0.1);
    expect(stop.update(1 / 60)).toBe(0.1);
    expect(stop.active).toBe(true);
    stop.update(1 / 60);
    expect(stop.update(1 / 60)).toBe(1);
    expect(stop.active).toBe(false);
  });

  it("counts combos inside the window with milestones and a capped multiplier", async () => {
    const { Combo } = await kit("feel");
    const combo = new Combo(0.5, 5, 3);
    for (let i = 0; i < 5; i++) {
      combo.hit();
      combo.update(0.2);
    }
    expect(combo.count).toBe(5);
    expect(combo.milestone).toBe(true);
    expect(combo.multiplier).toBe(2);
    for (let i = 0; i < 20; i++) combo.hit();
    expect(combo.multiplier).toBe(3);
    combo.update(0.6);
    expect(combo.count).toBe(0);
    expect(combo.best).toBe(25);
  });

  it("pools shockwave rings and fades them out", async () => {
    const THREE = await load(T);
    const { Shockwaves } = await kit("feel");
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera();
    const rings = new Shockwaves(scene, camera, "#ffcc00", 3);
    for (let i = 0; i < 5; i++) rings.emit({ x: i, y: 0, z: 0 }, { seconds: 0.2 });
    rings.update(0.1);
    const visible = () => scene.children.filter((c: { visible: boolean }) => c.visible).length;
    expect(scene.children.length).toBe(3);
    expect(visible()).toBe(3);
    rings.update(0.2);
    expect(visible()).toBe(0);
  });
});

describe.skipIf(!installed)("kit biome packs", () => {
  it("builds license-clean procedural coral, kelp, rocks and obsidian", async () => {
    const { makeCoral, makeKelp, makeLavaRock, makeObsidian } = await kit("biomes");
    for (const kind of ["branch", "fan", "brain", "tube"]) {
      const g = makeCoral(3, kind, "#ff6f91");
      expect(g.getAttribute("position").count, kind).toBeGreaterThan(30);
      expect(g.getAttribute("color"), kind).toBeTruthy();
      g.computeBoundingBox();
      expect(g.boundingBox.min.y, kind).toBeGreaterThan(-0.3);
    }
    const kelp = makeKelp(1, 3);
    kelp.computeBoundingBox();
    expect(kelp.boundingBox.max.y).toBeGreaterThan(1.5);
    const rock = makeLavaRock(2, 1);
    const glow = rock.getAttribute("glow");
    const values = Array.from(glow.array as Float32Array);
    expect(values.some((v) => v > 0.5)).toBe(true);
    expect(values.filter((v) => v > 0.5).length / values.length).toBeLessThan(0.5);
    expect(makeObsidian(4, 2).getAttribute("glow")).toBeTruthy();
  });

  it("scatters an underwater biome around a kept-clear track, instanced, and repeats it for runners", async () => {
    const THREE = await load(T);
    const { createBiome } = await kit("biomes");
    const scene = new THREE.Scene();
    const biome = createBiome(scene, { kind: "underwater", area: { minX: -30, maxX: 30, minZ: -200, maxZ: 40 }, repeatZ: 60, seed: 4, avoid: (x: number, _z: number, r: number) => Math.abs(x) - r < 5 });
    expect(biome.count).toBeGreaterThan(100);
    const meshes = biome.group.children.filter((c: { isInstancedMesh?: boolean }) => c.isInstancedMesh);
    expect(meshes.length).toBeGreaterThanOrEqual(5);
    expect(biome.group.children.length).toBeLessThanOrEqual(8);
    const m = new THREE.Matrix4();
    const p = new THREE.Vector3();
    for (const mesh of meshes) {
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, m);
        p.setFromMatrixPosition(m);
        expect(Math.abs(p.x)).toBeGreaterThan(4.5);
      }
    }
    expect(biome.group.children.some((c: { type: string }) => c.type === "Points")).toBe(true);
    biome.follow(-130);
    expect(biome.group.position.z).toBe(-180);
    biome.update(0.5);
    biome.dispose();
    expect(scene.children.length).toBe(0);
  });

  it("builds a lava biome without pools when the floor is already lava", async () => {
    const THREE = await load(T);
    const { createBiome } = await kit("biomes");
    const scene = new THREE.Scene();
    const biome = createBiome(scene, { kind: "lava", area: { minX: -20, maxX: 20, minZ: -20, maxZ: 20 }, pools: false, quality: "low" });
    expect(biome.count).toBeGreaterThan(10);
    expect(biome.group.children.every((c: { isInstancedMesh?: boolean }) => c.isInstancedMesh)).toBe(true);
  });
});

describe("kit sfx mood", () => {
  it("puts sound effects in the music's key and mood", async () => {
    const { tuneSfx } = await kit("audio");
    const minor = tuneSfx({ bpm: 108, sections: [{ pattern: { bass: [40, 0, 43, 0, 47], lead: [76, 79, 75, 72] } }] });
    expect(minor.minor).toBe(true);
    expect(minor.root % 12).toBe(4);
    expect(minor.wave).toBe("triangle");
    const major = tuneSfx({ bpm: 124, sections: [{ pattern: { bass: [48, 55, 52], lead: [72, 76, 79] } }] });
    expect(major.minor).toBe(false);
    expect(major.root % 12).toBe(0);
    expect(major.wave).toBe("square");
    expect(tuneSfx({ bpm: 90, sections: [{ pattern: { bass: [45, 52], lead: [69, 72, 76] } }] }).wave).toBe("sine");
    expect(tuneSfx(null).root).toBe(76);
  });
});
