import {
  BatchedMesh,
  Color,
  Euler,
  Group,
  InstancedMesh,
  LOD,
  Matrix4,

  Quaternion,
  Vector3,
  type BufferGeometry,
  type ColorRepresentation,
  type Material,
  type Mesh,
  type Object3D,
} from "three";

/**
 * Drawing lots of things cheaply.
 * - InstancedPool: thousands of copies of ONE mesh (coins, trees, bullets, crowds) in one draw call.
 * - batchMeshes: many DIFFERENT static meshes sharing one material (a town of props) in one draw call.
 * - makeLOD: swap detailed/simple versions by distance.
 * - ChunkManager: build and drop world chunks around the player (endless runners, open worlds).
 */

const m4 = new Matrix4();
const q = new Quaternion();
const e = new Euler();
const p = new Vector3();
const s = new Vector3();
const HIDDEN = new Matrix4().makeScale(0, 0, 0);

export type InstanceSpec = {
  position: { x: number; y: number; z: number };
  /** Yaw in radians, an Euler or a quaternion. */
  rotation?: number | Euler | Quaternion;
  scale?: number | { x: number; y: number; z: number };
  color?: ColorRepresentation;
};

export class InstancedPool {
  readonly mesh: InstancedMesh;
  private readonly free: number[] = [];
  private used = 0;
  private readonly live = new Set<number>();
  private dirty = false;
  private colorDirty = false;
  private readonly tmpColor = new Color();

  /**
   * `capacity` is fixed. Dynamic pools skip frustum culling (instances move);
   * pass { static: true } for scenery so the whole batch is culled when off-screen.
   */
  constructor(geometry: BufferGeometry, material: Material | Material[], readonly capacity: number, options: { static?: boolean; shadows?: boolean } = {}) {
    this.mesh = new InstancedMesh(geometry, material, capacity);
    this.mesh.count = 0;
    this.mesh.frustumCulled = options.static ?? false;
    this.mesh.castShadow = this.mesh.receiveShadow = options.shadows ?? true;
  }

  get count() {
    return this.live.size;
  }

  /** Adds an instance, returns its id (or -1 when full). */
  spawn(spec: InstanceSpec): number {
    const id = this.free.pop() ?? (this.used < this.capacity ? this.used++ : -1);
    if (id < 0) return -1;
    this.live.add(id);
    this.mesh.count = Math.max(this.mesh.count, id + 1);
    this.set(id, spec);
    return id;
  }

  /** Moves/re-colours an instance. Only the given fields change colour; transform is always rebuilt. */
  set(id: number, spec: InstanceSpec) {
    p.set(spec.position.x, spec.position.y, spec.position.z);
    const r = spec.rotation;
    if (r === undefined) q.identity();
    else if (typeof r === "number") q.setFromEuler(e.set(0, r, 0));
    else if (r instanceof Quaternion) q.copy(r);
    else q.setFromEuler(r);
    const sc = spec.scale ?? 1;
    if (typeof sc === "number") s.setScalar(sc);
    else s.set(sc.x, sc.y, sc.z);
    this.mesh.setMatrixAt(id, m4.compose(p, q, s));
    this.dirty = true;
    if (spec.color !== undefined) this.color(id, spec.color);
  }

  color(id: number, color: ColorRepresentation) {
    this.mesh.setColorAt(id, this.tmpColor.set(color));
    this.colorDirty = true;
  }

  /** Reads an instance's position. */
  position(id: number, out = new Vector3()) {
    this.mesh.getMatrixAt(id, m4);
    return out.setFromMatrixPosition(m4);
  }

  release(id: number) {
    if (!this.live.delete(id)) return;
    this.mesh.setMatrixAt(id, HIDDEN);
    this.free.push(id);
    this.dirty = true;
  }

  clear() {
    for (const id of [...this.live]) this.release(id);
  }

  forEach(fn: (id: number) => void) {
    this.live.forEach(fn);
  }

  /** Uploads changes. Call once per frame after moving instances. */
  update() {
    if (this.dirty) {
      this.mesh.instanceMatrix.needsUpdate = true;
      if (this.mesh.frustumCulled) this.mesh.computeBoundingSphere();
      this.dirty = false;
    }
    if (this.colorDirty && this.mesh.instanceColor) {
      this.mesh.instanceColor.needsUpdate = true;
      this.colorDirty = false;
    }
  }
}

/**
 * Merges static meshes that share ONE material into a BatchedMesh (one draw
 * call, per-object culling, different geometries allowed). Mesh colours from
 * MeshStandard/Basic/etc. materials become per-instance colours. The source
 * meshes are removed from their parents. Returns the batch (add it to the scene).
 * Geometries may mix indexed and non-indexed; only attributes they all share are kept.
 */
export function batchMeshes(meshes: Mesh[], material: Material, options: { shadows?: boolean } = {}): BatchedMesh {
  // BatchedMesh needs every geometry to have the same attributes and all (or none) indexed.
  const unique = [...new Set(meshes.map((m) => m.geometry))];
  const common = Object.keys(unique[0]?.attributes ?? {}).filter((name) => unique.every((g) => g.getAttribute(name)));
  const mixed = unique.some((g) => !g.getIndex()) && unique.some((g) => g.getIndex());
  const geos = new Map<BufferGeometry, { geometry: BufferGeometry; id: number }>();
  let vertices = 0;
  let indices = 0;
  for (const g of unique) {
    let geometry = mixed && g.getIndex() ? g.toNonIndexed() : g;
    if (Object.keys(geometry.attributes).length !== common.length) {
      geometry = geometry === g ? g.clone() : geometry;
      for (const name of Object.keys(geometry.attributes)) if (!common.includes(name)) geometry.deleteAttribute(name);
    }
    geos.set(g, { geometry, id: -1 });
    vertices += geometry.getAttribute("position").count;
    indices += geometry.getIndex()?.count ?? 0;
  }
  const batch = new BatchedMesh(meshes.length, vertices, indices, material);
  batch.castShadow = batch.receiveShadow = options.shadows ?? true;
  for (const entry of geos.values()) entry.id = batch.addGeometry(entry.geometry);
  const c = new Color();
  for (const mesh of meshes) {
    mesh.updateWorldMatrix(true, false);
    const id = batch.addInstance(geos.get(mesh.geometry)!.id);
    batch.setMatrixAt(id, mesh.matrixWorld);
    const mat = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as Material & { color?: Color };
    batch.setColorAt(id, mat?.color ? c.copy(mat.color) : c.set(0xffffff));
    mesh.removeFromParent();
  }
  return batch;
}

/** Distance-based detail: makeLOD([[detailed, 0], [simple, 30], [billboard, 80]]). Hysteresis avoids flicker. */
export function makeLOD(levels: [Object3D, number][], hysteresis = 0.1): LOD {
  const lod = new LOD();
  for (const [obj, distance] of levels) lod.addLevel(obj, distance, hysteresis);
  return lod;
}

export type ChunkOptions<T> = {
  /** Chunk edge length in world units. */
  size: number;
  /** Chunks kept around the focus: a number (square) or [x radius, z radius] ([0, 6] for a runner lane). */
  radius: number | [number, number];
  /** Builds a chunk's content at grid cell (cx, cz); add meshes to `group` (already placed at the chunk corner). */
  build: (cx: number, cz: number, group: Group) => T;
  /** Clean up (return pooled instances, etc.). The group is removed for you. */
  dispose?: (data: T, cx: number, cz: number, group: Group) => void;
  /** Most chunks built per update, to avoid hitches (default 2). */
  budget?: number;
};

/**
 * Streams a grid of chunks around a moving point: nearest chunks are built
 * first, a few per frame; chunks past radius + 1 are disposed. Each chunk is
 * a Group at (cx * size, 0, cz * size), so normal frustum culling applies.
 *
 *   const world = new ChunkManager(game.scene, { size: 40, radius: [0, 5], build: (cx, cz, g) => buildSegment(cz, g) });
 *   game.onUpdate(() => world.update(player.position));
 */
export class ChunkManager<T = void> {
  readonly chunks = new Map<string, { cx: number; cz: number; group: Group; data: T }>();
  private readonly rx: number;
  private readonly rz: number;

  constructor(
    readonly parent: Object3D,
    private readonly options: ChunkOptions<T>,
  ) {
    const r = options.radius;
    [this.rx, this.rz] = Array.isArray(r) ? r : [r, r];
  }

  /** Cell coordinates of a world position. */
  cell(x: number, z: number): [number, number] {
    return [Math.floor(x / this.options.size), Math.floor(z / this.options.size)];
  }

  update(focus: { x: number; z: number }) {
    const [fx, fz] = this.cell(focus.x, focus.z);
    for (const [key, c] of this.chunks) {
      if (Math.abs(c.cx - fx) > this.rx + 1 || Math.abs(c.cz - fz) > this.rz + 1) {
        this.options.dispose?.(c.data, c.cx, c.cz, c.group);
        c.group.removeFromParent();
        this.chunks.delete(key);
      }
    }
    const wanted: [number, number, number][] = [];
    for (let x = fx - this.rx; x <= fx + this.rx; x++)
      for (let z = fz - this.rz; z <= fz + this.rz; z++) if (!this.chunks.has(`${x},${z}`)) wanted.push([x, z, (x - fx) ** 2 + (z - fz) ** 2]);
    wanted.sort((a, b) => a[2] - b[2]);
    const budget = this.options.budget ?? 2;
    for (const [cx, cz] of wanted.slice(0, budget)) {
      const group = new Group();
      group.position.set(cx * this.options.size, 0, cz * this.options.size);
      const data = this.options.build(cx, cz, group);
      this.parent.add(group);
      this.chunks.set(`${cx},${cz}`, { cx, cz, group, data });
    }
  }

  /** Disposes everything (level restart). */
  clear() {
    for (const c of this.chunks.values()) {
      this.options.dispose?.(c.data, c.cx, c.cz, c.group);
      c.group.removeFromParent();
    }
    this.chunks.clear();
  }
}

/** Deterministic uint32 seed for a chunk cell, so the same chunk rebuilds identically: rng(cellSeed(cx, cz)). */
export function cellSeed(cx: number, cz: number, salt = 0): number {
  let h = (Math.imul(cx | 0, 73856093) ^ Math.imul(cz | 0, 19349663) ^ Math.imul(salt | 0, 83492791)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 2246822507) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 3266489909) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}
