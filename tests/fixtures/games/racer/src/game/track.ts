/**
 * Dune Drift track: a closed spline road across sunset dunes, with checkpoints.
 */
import { BufferAttribute, BufferGeometry, CatmullRomCurve3, DoubleSide, Mesh, MeshStandardMaterial, Vector3, type Scene } from "three";

import { makeTerrain, named } from "../kit";

const POINTS: [number, number][] = [
  [0, 0], [40, -10], [70, 15], [60, 55], [20, 70], [-25, 60], [-55, 30], [-50, -15], [-20, -30],
];

export const ROAD_HALF = 5;

export class Track {
  readonly curve: CatmullRomCurve3;
  readonly checkpoints: Vector3[] = [];
  readonly samples: Vector3[] = [];
  readonly length: number;

  constructor(scene: Scene) {
    this.curve = new CatmullRomCurve3(POINTS.map(([x, z]) => new Vector3(x, 0, z)), true, "centripetal");
    this.length = this.curve.getLength();
    const n = 400;
    for (let i = 0; i < n; i++) this.samples.push(this.curve.getPointAt(i / n));
    for (let i = 0; i < 8; i++) this.checkpoints.push(this.curve.getPointAt(i / 8));

    // Road ribbon.
    const pos: number[] = [];
    const uv: number[] = [];
    const index: number[] = [];
    for (let i = 0; i <= n; i++) {
      const t = (i % n) / n;
      const p = this.curve.getPointAt(t);
      const tan = this.curve.getTangentAt(t);
      const side = new Vector3(-tan.z, 0, tan.x).normalize();
      pos.push(p.x + side.x * ROAD_HALF, 0.05, p.z + side.z * ROAD_HALF, p.x - side.x * ROAD_HALF, 0.05, p.z - side.z * ROAD_HALF);
      uv.push(0, i * 0.5, 1, i * 0.5);
      if (i < n) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    }
    const geo = new BufferGeometry();
    geo.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
    geo.setAttribute("uv", new BufferAttribute(new Float32Array(uv), 2));
    geo.setIndex(index);
    geo.computeVertexNormals();
    const road = named(new Mesh(geo, new MeshStandardMaterial({ color: "#5a3f3a", roughness: 0.9, side: DoubleSide })), "road");
    road.receiveShadow = true;
    scene.add(road);

    // Dunes, flattened under the road.
    const { mesh } = makeTerrain({ size: 260, segments: 110, height: 7, scale: 0.02, seed: 3, color: "#e8b07a" });
    const p = mesh.geometry.attributes.position as BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const d = this.distance(new Vector3(p.getX(i), 0, p.getZ(i)));
      const k = Math.min(1, Math.max(0, (d - ROAD_HALF - 2) / 14));
      p.setY(i, p.getY(i) * k - 0.2);
    }
    mesh.geometry.computeVertexNormals();
    scene.add(mesh);
  }

  /** Distance from a point to the road centre line (sampled). */
  distance(at: Vector3): number {
    let best = Infinity;
    for (const s of this.samples) best = Math.min(best, (s.x - at.x) ** 2 + (s.z - at.z) ** 2);
    return Math.sqrt(best);
  }
}
