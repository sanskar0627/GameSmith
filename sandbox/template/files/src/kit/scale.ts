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

const m4 = new Matrix4();
const q = new Quaternion();
const e = new Euler();
const p = new Vector3();
const s = new Vector3();
const HIDDEN = new Matrix4().makeScale(0, 0, 0);

export type InstanceSpec = {
  position: { x: number; y: number; z: number };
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

  constructor(geometry: BufferGeometry, material: Material | Material[], readonly capacity: number, options: { static?: boolean; shadows?: boolean } = {}) {
    this.mesh = new InstancedMesh(geometry, material, capacity);
    this.mesh.count = 0;
    this.mesh.frustumCulled = options.static ?? false;
    this.mesh.castShadow = this.mesh.receiveShadow = options.shadows ?? true;
  }

  get count() {
    return this.live.size;
  }

  spawn(spec: InstanceSpec): number {
    const id = this.free.pop() ?? (this.used < this.capacity ? this.used++ : -1);
    if (id < 0) return -1;
    this.live.add(id);
    this.mesh.count = Math.max(this.mesh.count, id + 1);
    this.set(id, spec);
    return id;
  }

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

export function batchMeshes(meshes: Mesh[], material: Material, options: { shadows?: boolean } = {}): BatchedMesh {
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

export function makeLOD(levels: [Object3D, number][], hysteresis = 0.1): LOD {
  const lod = new LOD();
  for (const [obj, distance] of levels) lod.addLevel(obj, distance, hysteresis);
  return lod;
}

export type ChunkOptions<T> = {
  size: number;
  radius: number | [number, number];
  build: (cx: number, cz: number, group: Group) => T;
  dispose?: (data: T, cx: number, cz: number, group: Group) => void;
  budget?: number;
};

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

  clear() {
    for (const c of this.chunks.values()) {
      this.options.dispose?.(c.data, c.cx, c.cz, c.group);
      c.group.removeFromParent();
    }
    this.chunks.clear();
  }
}

export function cellSeed(cx: number, cz: number, salt = 0): number {
  let h = (Math.imul(cx | 0, 73856093) ^ Math.imul(cz | 0, 19349663) ^ Math.imul(salt | 0, 83492791)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 2246822507) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 3266489909) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}
