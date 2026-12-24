/**
 * Sky Garden level: floating pastel islands, crystals and a goal beacon.
 */
import { BoxGeometry, CylinderGeometry, Group, Mesh, MeshStandardMaterial, OctahedronGeometry, type Scene } from "three";

import { aabb, jitterColor, named, rng, type AABB, type Palette } from "../kit";
import { T } from "./tunables";

export type Platform = { box: AABB; mesh: Mesh; move?: { axis: "x" | "z"; range: number; speed: number; origin: number; phase: number } };

const LAYOUT: [number, number, number, number, number, number][] = [
  // x, y, z, width, height, depth
  [0, -0.5, 0, 8, 1, 8],
  [0, 0.5, -9, 4, 1, 4],
  [5, 1.6, -15, 4, 1, 4],
  [0, 2.6, -21, 3, 1, 3],
  [-6, 3.4, -25, 4, 1, 4],
  [-6, 4.4, -33, 3, 1, 3],
  [0, 5.2, -38, 5, 1, 5],
];

export class Level {
  readonly platforms: Platform[] = [];
  readonly crystals: Mesh[] = [];
  readonly goal: Group;
  readonly spawn = { x: 0, y: 1, z: 0 };

  constructor(scene: Scene, palette: Palette) {
    const rand = rng(7);
    const top = new MeshStandardMaterial({ color: palette.ground, flatShading: true, roughness: 0.9 });
    for (const [x, y, z, w, h, d] of LAYOUT) this.addPlatform(scene, x, y, z, w, h, d, top, rand);
    // A moving bridge between islands 3 and 4.
    const mover = this.addPlatform(scene, -3, 3, -23, 2.5, 0.6, 2.5, new MeshStandardMaterial({ color: palette.secondary, flatShading: true }), rand);
    mover.move = { axis: "x", range: 2.5, speed: T.world.bridgeSpeed, origin: -3, phase: 0 };
    named(mover.mesh, "moving-bridge");

    const crystalGeo = new OctahedronGeometry(0.4, 0);
    const crystalMat = new MeshStandardMaterial({ color: palette.accent, emissive: palette.accent, emissiveIntensity: 0.6, flatShading: true });
    for (const [x, y, z] of LAYOUT.slice(1, 6)) {
      const c = named(new Mesh(crystalGeo, crystalMat), "crystal");
      c.position.set(x, y + 1.6, z);
      c.castShadow = true;
      scene.add(c);
      this.crystals.push(c);
    }

    this.goal = named(new Group(), "beacon");
    const pillar = new Mesh(new CylinderGeometry(0.35, 0.5, 3, 6), new MeshStandardMaterial({ color: palette.primary, flatShading: true }));
    pillar.position.y = 1.5;
    const flame = new Mesh(new OctahedronGeometry(0.6, 1), new MeshStandardMaterial({ color: palette.glow, emissive: palette.glow, emissiveIntensity: 1.2, flatShading: true }));
    flame.position.y = 3.4;
    flame.name = "flame";
    this.goal.add(pillar, flame);
    const [gx, gy, gz] = LAYOUT.at(-1)!;
    this.goal.position.set(gx, gy + 0.5, gz);
    scene.add(this.goal);
  }

  private addPlatform(scene: Scene, x: number, y: number, z: number, w: number, h: number, d: number, mat: MeshStandardMaterial, rand: () => number): Platform {
    const mesh = named(new Mesh(new BoxGeometry(w, h, d), mat.clone()), "island");
    (mesh.material as MeshStandardMaterial).color = jitterColor(mat.color, 0.06, rand);
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    // Rocky underside so islands look like islands.
    const rock = named(new Mesh(new CylinderGeometry(Math.min(w, d) * 0.45, 0.2, 2.2, 7), new MeshStandardMaterial({ color: "#b79fc4", flatShading: true })), "island-rock");
    rock.position.y = -h / 2 - 1.1;
    mesh.add(rock);
    scene.add(mesh);
    const platform: Platform = { box: aabb(x, y, z, w, h, d), mesh };
    this.platforms.push(platform);
    return platform;
  }

  /** Moves platforms; returns how far each moved this frame (to carry the player). */
  update(t: number): Map<AABB, { x: number; z: number }> {
    const deltas = new Map<AABB, { x: number; z: number }>();
    for (const p of this.platforms) {
      if (!p.move) continue;
      const before = p.box.center[p.move.axis];
      if (p.mesh.name === "moving-bridge") p.move.speed = T.world.bridgeSpeed;
      const next = p.move.origin + Math.sin(t * p.move.speed + p.move.phase) * p.move.range;
      p.box.center[p.move.axis] = next;
      p.mesh.position[p.move.axis] = next;
      deltas.set(p.box, { x: p.move.axis === "x" ? next - before : 0, z: p.move.axis === "z" ? next - before : 0 });
    }
    for (const [i, c] of this.crystals.entries()) {
      c.rotation.y = t * T.world.crystalSpin + i;
      c.position.y += Math.sin(t * 3 + i) * 0.004;
    }
    const flame = this.goal.getObjectByName("flame");
    if (flame) {
      flame.rotation.y = t * 1.5;
      flame.scale.setScalar(1 + Math.sin(t * 4) * 0.08);
    }
    return deltas;
  }

  get boxes(): AABB[] {
    return this.platforms.map((p) => p.box);
  }
}
