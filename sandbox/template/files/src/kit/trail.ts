import { AdditiveBlending, BufferAttribute, BufferGeometry, Color, DoubleSide, Mesh, MeshBasicMaterial, Vector3, type ColorRepresentation, type Scene } from "three";

/**
 * Ribbon trail behind a moving object (neon racers, comets, skid marks).
 *   const trail = new Trail(scene, "#19e3ff", 40, 0.4);
 *   game.onUpdate(() => trail.push(car.position));
 */
export class Trail {
  private readonly points: Vector3[] = [];
  private readonly geometry = new BufferGeometry();
  private readonly positions: Float32Array;
  readonly mesh: Mesh;

  constructor(
    scene: Scene,
    color: ColorRepresentation = "#ffffff",
    private readonly length = 32,
    private readonly width = 0.3,
    options: { additive?: boolean; flat?: boolean } = {},
  ) {
    this.positions = new Float32Array(length * 2 * 3);
    this.geometry.setAttribute("position", new BufferAttribute(this.positions, 3));
    const index: number[] = [];
    for (let i = 0; i < length - 1; i++) {
      const a = i * 2;
      index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    this.geometry.setIndex(index);
    const material = new MeshBasicMaterial({
      color: new Color(color),
      transparent: true,
      opacity: 0.8,
      side: DoubleSide,
      depthWrite: false,
      blending: options.additive === false ? undefined : AdditiveBlending,
    });
    this.mesh = new Mesh(this.geometry, material);
    this.mesh.frustumCulled = false;
    this.flat = options.flat ?? false;
    scene.add(this.mesh);
  }

  private readonly flat: boolean;

  push(point: Vector3) {
    this.points.unshift(point.clone());
    if (this.points.length > this.length) this.points.pop();
    const up = new Vector3(0, 1, 0);
    const side = new Vector3();
    for (let i = 0; i < this.length; i++) {
      const p = this.points[Math.min(i, this.points.length - 1)]!;
      const q = this.points[Math.min(i + 1, this.points.length - 1)]!;
      const dir = new Vector3().subVectors(p, q);
      if (dir.lengthSq() < 1e-8) dir.set(0, 0, 1);
      side.crossVectors(dir.normalize(), up).normalize();
      const w = this.width * (1 - i / this.length);
      const off = this.flat ? side : up;
      this.positions.set([p.x + off.x * w, p.y + off.y * w, p.z + off.z * w], i * 6);
      this.positions.set([p.x - off.x * w, p.y - off.y * w, p.z - off.z * w], i * 6 + 3);
    }
    this.geometry.attributes.position!.needsUpdate = true;
    this.geometry.computeBoundingSphere();
  }

  clear() {
    this.points.length = 0;
    this.positions.fill(0);
    this.geometry.attributes.position!.needsUpdate = true;
  }
}
