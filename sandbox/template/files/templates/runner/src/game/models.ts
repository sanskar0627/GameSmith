import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  DynamicDrawUsage,
  InstancedMesh,
  Material,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  Quaternion,
  Scene,
  Vector3,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

import { loadModel, named, type Model, type ModelOptions } from "../kit";

/**
 * Model helpers on top of the kit's loadModel:
 * - safeModel: never throws; a missing id becomes a visible placeholder box
 *   and a console error (the playtest reports it, so it gets fixed).
 * - Props: one static model drawn many times with InstancedMesh (one draw
 *   call per material for ALL copies). Used for buildings, train cars,
 *   barriers, coins: the draw-call budget stays under ~150 on phones.
 */

export async function safeModel(id: string, options: ModelOptions = {}): Promise<Model> {
  try {
    return await loadModel(id, options);
  } catch (error) {
    console.error(`[runner] ${(error as Error).message}. Pick an id from search_assets.`);
    const h = options.height ?? options.fit ?? 1;
    const mesh = new Mesh(new BoxGeometry(h * 0.6, h, h * 0.6), new MeshStandardMaterial({ color: "#ff00aa" }));
    mesh.position.y = h / 2;
    const root = new Object3D();
    root.add(mesh);
    return {
      scene: root as Model["scene"],
      animations: [],
      size: new Vector3(h * 0.6, h, h * 0.6),
      clip: () => undefined,
    };
  }
}

/** Multiplies a color into every material of a model (skins, themed props). */
export function tintModel(root: Object3D, tint: string | undefined, emissive?: { color: string; intensity: number }) {
  if (!tint && !emissive) return;
  const color = tint ? new Color(tint) : null;
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    const mats = (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).map((m) => {
      const copy = (m as MeshStandardMaterial).clone();
      if (color && copy.color) copy.color.multiply(color);
      if (emissive && "emissive" in copy) {
        copy.emissive = new Color(emissive.color);
        copy.emissiveIntensity = emissive.intensity;
      }
      return copy;
    });
    mesh.material = Array.isArray(mesh.material) ? mats : mats[0]!;
  });
}

/**
 * A non-indexed copy with plain float attributes. Library models are
 * meshopt-quantized (normalized int16 positions): transforming those in
 * place would clamp them, so they are expanded first.
 */
function floatGeometry(source: BufferGeometry): BufferGeometry {
  const flat = source.index ? source.toNonIndexed() : source.clone();
  const out = new BufferGeometry();
  for (const name of ["position", "normal", "uv"]) {
    const a = flat.getAttribute(name);
    if (!a) continue;
    const size = a.itemSize;
    const data = new Float32Array(a.count * size);
    for (let i = 0; i < a.count; i++) {
      data[i * size] = a.getX(i);
      if (size > 1) data[i * size + 1] = a.getY(i);
      if (size > 2) data[i * size + 2] = a.getZ(i);
      if (size > 3) data[i * size + 3] = a.getW(i);
    }
    out.setAttribute(name, new BufferAttribute(data, size));
  }
  return out;
}

const _m = new Matrix4();
const _q = new Quaternion();
const _s = new Vector3();
const _p = new Vector3();
const _up = new Vector3(0, 1, 0);

/** A static model drawn with InstancedMesh. Slots are reused: show(i, ...) / hide(i). */
export class Props {
  readonly meshes: InstancedMesh[] = [];
  /** Size of one copy at scale 1 (after the model's own normalisation). */
  readonly size: Vector3;
  private free: number[] = [];
  private dirty = false;

  constructor(
    scene: Scene,
    model: Model,
    readonly capacity: number,
    { dynamic = false, tint, name }: { dynamic?: boolean; tint?: string; name?: string } = {},
  ) {
    this.size = model.size.clone();
    model.scene.updateMatrixWorld(true);
    // Bake every mesh into world space, grouped by material.
    const byMaterial = new Map<Material, BufferGeometry[]>();
    model.scene.traverse((o) => {
      const mesh = o as Mesh;
      if (!mesh.isMesh || Array.isArray(mesh.material)) return;
      const geometry = floatGeometry(mesh.geometry).applyMatrix4(mesh.matrixWorld);
      const list = byMaterial.get(mesh.material) ?? [];
      list.push(geometry);
      byMaterial.set(mesh.material, list);
    });
    for (const [material, geometries] of byMaterial) {
      // mergeGeometries needs the same attributes everywhere: keep the shared ones.
      const shared = ["position", "normal", "uv"].filter((n) => geometries.every((g) => g.getAttribute(n)));
      for (const g of geometries) for (const n of Object.keys(g.attributes)) if (!shared.includes(n)) g.deleteAttribute(n);
      const merged = mergeGeometries(geometries, false);
      if (!merged) continue;
      let mat = material;
      if (tint && (material as MeshStandardMaterial).color) {
        mat = material.clone();
        (mat as MeshStandardMaterial).color.multiply(new Color(tint));
      }
      const inst = named(new InstancedMesh(merged, mat, capacity), name ?? model.scene.userData.gsName ?? model.scene.name ?? "prop");
      if (model.scene.userData.gsAsset) inst.userData.gsAsset = model.scene.userData.gsAsset;
      inst.count = capacity;
      inst.frustumCulled = false;
      if (dynamic) inst.instanceMatrix.setUsage(DynamicDrawUsage);
      scene.add(inst);
      this.meshes.push(inst);
    }
    for (let i = capacity - 1; i >= 0; i--) {
      this.free.push(i);
      this.write(i, _m.makeScale(0, 0, 0));
    }
    this.commit();
  }

  /** Takes a free slot (or -1 when full). */
  take(): number {
    return this.free.pop() ?? -1;
  }

  release(slot: number) {
    if (slot < 0) return;
    this.write(slot, _m.makeScale(0, 0, 0));
    this.free.push(slot);
  }

  /** Places a slot: position, yaw (radians) and uniform or per-axis scale. */
  place(slot: number, x: number, y: number, z: number, yaw = 0, scale: number | Vector3 = 1) {
    if (slot < 0) return;
    _q.setFromAxisAngle(_up, yaw);
    if (typeof scale === "number") _s.setScalar(scale);
    else _s.copy(scale);
    this.write(slot, _m.compose(_p.set(x, y, z), _q, _s));
  }

  setMatrix(slot: number, matrix: Matrix4) {
    if (slot >= 0) this.write(slot, matrix);
  }

  private write(slot: number, matrix: Matrix4) {
    for (const mesh of this.meshes) mesh.setMatrixAt(slot, matrix);
    this.dirty = true;
  }

  /** Uploads changed matrices (call once per frame). */
  commit() {
    if (!this.dirty) return;
    for (const mesh of this.meshes) mesh.instanceMatrix.needsUpdate = true;
    this.dirty = false;
  }

  get used() {
    return this.capacity - this.free.length;
  }
}
