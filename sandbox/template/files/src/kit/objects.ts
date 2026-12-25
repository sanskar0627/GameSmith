import { Box3, Color, Material, Mesh, Object3D, Vector3, type Scene } from "three";

export type ObjectOverride = {
  scale?: number;
  color?: string;
  hidden?: boolean;
  copies?: [number, number, number][];
};

const overrideFiles = import.meta.glob<Record<string, ObjectOverride>>("../gamesmith-overrides.json", { eager: true, import: "default" });
const overrides: Record<string, ObjectOverride> = Object.values(overrideFiles)[0] ?? {};

function callerFile(): string | undefined {
  const stack = new Error().stack ?? "";
  for (const line of stack.split("\n").slice(2)) {
    const match = /(src\/(?!kit\/)[\w./-]+\.ts)/.exec(line);
    if (match) return match[1];
  }
  return undefined;
}

export function named<T extends Object3D>(object: T, name: string): T {
  object.name = name;
  object.userData.gsName = name;
  const source = callerFile();
  if (source) object.userData.gsSource = source;
  return object;
}

export function objectKey(object: Object3D): string | null {
  const key = object.userData.gsName ?? object.name;
  return typeof key === "string" && key ? key : null;
}

const NEAR_WRAPPER_HOPS = 2;
const MAX_WRAPPER_HOPS = 4;

function within(node: Object3D, ancestor: Object3D): boolean {
  for (let o: Object3D | null = node; o; o = o.parent) if (o === ancestor) return true;
  return false;
}

function wrapsOnly(wrapper: Object3D, asset: Object3D): boolean {
  let other = false;
  wrapper.traverse((o) => {
    if (!other && o !== wrapper && typeof o.userData.gsName === "string" && !within(o, asset)) other = true;
  });
  return !other;
}

export function selectable(hit: Object3D): Object3D {
  let nearest: Object3D | null = null;
  for (let o: Object3D | null = hit; o; o = o.parent) {
    if ((o as Scene).isScene) break;
    if (typeof o.userData.gsName === "string") {
      nearest = o;
      break;
    }
  }
  if (nearest?.userData.gsAsset) {
    let parent = nearest.parent;
    for (let i = 0; i < MAX_WRAPPER_HOPS && parent && !(parent as Scene).isScene; i++, parent = parent.parent) {
      if (typeof parent.userData.gsName === "string" && !parent.userData.gsAsset) return i < NEAR_WRAPPER_HOPS || wrapsOnly(parent, nearest) ? parent : nearest;
    }
  }
  if (nearest) return nearest;
  for (let o: Object3D | null = hit; o; o = o.parent) {
    if ((o as Scene).isScene) break;
    if (o.name) return o;
  }
  return hit;
}

function ownMaterials(object: Object3D, visit: (material: Material & { color?: Color }) => void) {
  object.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh || !mesh.material) return;
    if (!mesh.userData.gsOwnMaterial) {
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map((m) => m.clone()) : mesh.material.clone();
      mesh.userData.gsOwnMaterial = true;
    }
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) visit(material as Material & { color?: Color });
  });
}

export function recolorObject(object: Object3D, color: string) {
  const next = new Color(color);
  ownMaterials(object, (material) => {
    if (material.color) material.color.copy(next);
  });
  object.traverse((o) => {
    o.userData.gsTint = color;
  });
}

function needsTint(object: Object3D, color: string): boolean {
  let stale = false;
  object.traverse((o) => {
    if (!stale && (o as Mesh).isMesh && o.userData.gsTint !== color) stale = true;
  });
  return stale;
}

export function scaleObject(object: Object3D, factor: number) {
  object.scale.multiplyScalar(factor);
}

export function duplicateObject(object: Object3D, at?: Vector3): Object3D | null {
  const parent = object.parent;
  if (!parent) return null;
  const copy = object.clone(true);
  copy.userData = { ...object.userData, gsCopy: true };
  if (at) copy.position.copy(at);
  else {
    const size = new Box3().setFromObject(object).getSize(new Vector3());
    copy.position.x += Math.max(size.x, 0.5) * 1.2;
  }
  parent.add(copy);
  return copy;
}

export function firstColor(object: Object3D): string | undefined {
  let found: string | undefined;
  object.traverse((o) => {
    if (found) return;
    const material = (o as Mesh).material as (Material & { color?: Color }) | Material[] | undefined;
    const first = Array.isArray(material) ? material[0] : material;
    const color = (first as (Material & { color?: Color }) | undefined)?.color;
    if ((o as Mesh).isMesh && color) found = `#${color.getHexString()}`;
  });
  return found;
}

function applyOverride(object: Object3D, override: ObjectOverride, first: boolean) {
  if (override.scale && Number.isFinite(override.scale)) scaleObject(object, override.scale);
  if (override.color) recolorObject(object, override.color);
  if (override.hidden) object.visible = false;
  if (first && override.copies) {
    for (const [x, y, z] of override.copies.slice(0, 50)) duplicateObject(object, new Vector3(x, y, z));
  }
}

export function trackOverrides(scene: Scene, table: Record<string, ObjectOverride> = overrides): () => void {
  const names = Object.keys(table);
  if (names.length === 0) return () => {};
  const seen = new WeakSet<Object3D>();
  const copied = new Set<string>();
  const tinted = new Set<Object3D>();
  const scan = () => {
    for (const o of tinted) {
      const key = objectKey(o);
      const color = key ? table[key]?.color : undefined;
      if (!o.parent) tinted.delete(o);
      else if (color && needsTint(o, color)) recolorObject(o, color);
    }
    scene.traverse((o) => {
      if (seen.has(o) || o.userData.gsCopy) return;
      const key = objectKey(o);
      const override = key ? table[key] : undefined;
      if (!key || !override) return;
      seen.add(o);
      if (override.color) tinted.add(o);
      applyOverride(o, override, !copied.has(key));
      copied.add(key);
    });
  };
  scan();
  const timer = setInterval(scan, 250);
  return () => clearInterval(timer);
}
