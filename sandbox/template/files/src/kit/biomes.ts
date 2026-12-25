import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DodecahedronGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  OctahedronGeometry,
  PlaneGeometry,
  Points,
  Quaternion,
  RepeatWrapping,
  ShaderMaterial,
  SphereGeometry,
  SRGBColorSpace,
  Vector3,
  type Material,
  type Object3D,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

import type { QualityTier } from "./engine";
import { named } from "./objects";
import { rng } from "./random";

export type BiomeKind = "underwater" | "lava";

export type BiomeColors = {
  coral: string[];
  kelp: string;
  bubbles: string;
  rock: string;
  glow: string;
  obsidian: string;
  magma: string;
};

export type BiomeArea = { minX: number; maxX: number; minZ: number; maxZ: number };

export type BiomeOptions = {
  kind: BiomeKind;
  area: BiomeArea;
  density?: number;
  seed?: number;
  scale?: number;
  colors?: Partial<BiomeColors>;
  ground?: (x: number, z: number) => number;
  avoid?: (x: number, z: number, radius: number) => boolean;
  repeatZ?: number;
  quality?: QualityTier;
  pools?: boolean;
  bubbles?: boolean;
};

export type Biome = {
  group: Group;
  kind: BiomeKind;
  count: number;
  update(dt: number): void;
  follow(z: number): void;
  dispose(): void;
};

export const BIOME_COLORS: Record<BiomeKind, BiomeColors> = {
  underwater: { coral: ["#ff6f91", "#ff9a5c", "#ffd166", "#c77dff", "#4cc9f0"], kelp: "#3f9b4f", bubbles: "#d8f6ff", rock: "#4d6b78", glow: "#7ff6ff", obsidian: "#1b2a3a", magma: "#2fd5ff" },
  lava: { coral: ["#5a3a30"], kelp: "#3a2a24", bubbles: "#ffb347", rock: "#1e1716", glow: "#ff5a1f", obsidian: "#221c2a", magma: "#ff6a1a" },
};

type Rand = () => number;

const up = new Vector3(0, 1, 0);

function jitter(geometry: BufferGeometry, rand: Rand, amount: number, seedScale = 1.7, grain = 1): BufferGeometry {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  const p = g.getAttribute("position") as BufferAttribute;
  const offsets = new Map<string, number>();
  for (let i = 0; i < p.count; i++) {
    const key = `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
    let k = offsets.get(key);
    if (k === undefined) {
      const x = p.getX(i);
      const y = p.getY(i);
      const z = p.getZ(i);
      const smooth = Math.sin(x * seedScale + z * seedScale * 0.7) * 0.6 + Math.sin(y * seedScale * 1.3 - x * seedScale * 0.8) * 0.4;
      k = 1 + (rand() - 0.5) * 2 * amount * grain + smooth * amount * (1.5 - grain);
      offsets.set(key, k);
    }
    p.setXYZ(i, p.getX(i) * k, p.getY(i) * k, p.getZ(i) * k);
  }
  g.computeVertexNormals();
  return g;
}

function paint(geometry: BufferGeometry, color: (y: number, i: number) => Color): BufferGeometry {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  const p = g.getAttribute("position") as BufferAttribute;
  const colors = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const c = color(p.getY(i), i);
    colors.set([c.r, c.g, c.b], i * 3);
  }
  g.setAttribute("color", new BufferAttribute(colors, 3));
  return g;
}

function setGlow(geometry: BufferGeometry, glow: (x: number, y: number, z: number, nx: number, ny: number, nz: number) => number): BufferGeometry {
  const p = geometry.getAttribute("position") as BufferAttribute;
  const n = geometry.getAttribute("normal") as BufferAttribute;
  const values = new Float32Array(p.count);
  for (let i = 0; i < p.count; i++) values[i] = Math.max(0, Math.min(1, glow(p.getX(i), p.getY(i), p.getZ(i), n.getX(i), n.getY(i), n.getZ(i))));
  geometry.setAttribute("glow", new BufferAttribute(values, 1));
  return geometry;
}

function merged(parts: BufferGeometry[]): BufferGeometry {
  const clean = parts.map((g) => {
    const flat = g.index ? g.toNonIndexed() : g;
    for (const name of Object.keys(flat.attributes)) if (!["position", "normal", "color", "glow", "uv"].includes(name)) flat.deleteAttribute(name);
    if (!flat.getAttribute("uv")) flat.setAttribute("uv", new Float32BufferAttribute(new Float32Array(flat.getAttribute("position").count * 2), 2));
    return flat;
  });
  return mergeGeometries(clean) ?? clean[0]!;
}

export function makeCoral(seed = 1, kind: "branch" | "fan" | "brain" | "tube" = "branch", color = "#ff6f91"): BufferGeometry {
  const rand = rng(seed);
  const base = new Color(color);
  const tip = base.clone().offsetHSL(0.03, 0.05, 0.2);
  const shade = (y: number, top: number) => base.clone().lerp(tip, Math.max(0, Math.min(1, y / top)));
  if (kind === "brain") {
    const g = jitter(new IcosahedronGeometry(0.7, 3), rand, 0.08, 9);
    g.scale(1, 0.62, 1).translate(0, 0.32, 0);
    const p = g.getAttribute("position") as BufferAttribute;
    return paint(g, (y, i) => base.clone().offsetHSL(0, 0, Math.sin(p.getX(i) * 14 + p.getZ(i) * 11) * 0.09 + y * 0.12));
  }
  if (kind === "fan") {
    const parts: BufferGeometry[] = [];
    const spread = (from: Vector3, angle: number, length: number, radius: number, depth: number) => {
      const dir = new Vector3(Math.sin(angle), Math.cos(angle), 0);
      const seg = new CylinderGeometry(radius * 0.75, radius, length, 5).translate(0, length / 2, 0);
      seg.applyQuaternion(new Quaternion().setFromUnitVectors(up, dir));
      seg.translate(from.x, from.y, from.z + (rand() - 0.5) * 0.03);
      parts.push(seg);
      const end = from.clone().addScaledVector(dir, length);
      if (depth <= 0) return;
      for (const turn of [-0.42, 0.42]) spread(end, angle + turn * (0.7 + rand() * 0.6), length * (0.7 + rand() * 0.15), radius * 0.78, depth - 1);
    };
    spread(new Vector3(), 0, 0.32, 0.07, 4);
    return paint(merged(parts), (y) => shade(y, 1.4));
  }
  if (kind === "tube") {
    const parts: BufferGeometry[] = [];
    const n = 4 + Math.floor(rand() * 4);
    for (let i = 0; i < n; i++) {
      const h = 0.5 + rand() * 0.9;
      const r = 0.07 + rand() * 0.07;
      const a = rand() * Math.PI * 2;
      const d = rand() * 0.28;
      parts.push(new CylinderGeometry(r * 1.15, r, h, 8, 1, true).translate(Math.cos(a) * d, h / 2, Math.sin(a) * d));
      parts.push(new CylinderGeometry(r * 1.2, r * 1.2, 0.05, 8).translate(Math.cos(a) * d, h, Math.sin(a) * d));
    }
    return paint(merged(parts), (y) => shade(y, 1.4));
  }
  const parts: BufferGeometry[] = [];
  const grow = (from: Vector3, dir: Vector3, length: number, radius: number, depth: number) => {
    const seg = new CylinderGeometry(radius * 0.7, radius, length, 6).translate(0, length / 2, 0);
    seg.applyQuaternion(new Quaternion().setFromUnitVectors(up, dir));
    seg.translate(from.x, from.y, from.z);
    parts.push(seg);
    const end = from.clone().addScaledVector(dir, length);
    if (depth <= 0) {
      parts.push(new SphereGeometry(radius * 0.85, 6, 4).translate(end.x, end.y, end.z));
      return;
    }
    const branches = 2 + (rand() < 0.4 ? 1 : 0);
    for (let b = 0; b < branches; b++) {
      const next = dir
        .clone()
        .add(new Vector3((rand() - 0.5) * 1.4, 0.35 + rand() * 0.4, (rand() - 0.5) * 1.4))
        .normalize();
      grow(end, next, length * (0.62 + rand() * 0.2), radius * 0.7, depth - 1);
    }
  };
  grow(new Vector3(), up.clone(), 0.5, 0.13, 3);
  return paint(merged(parts), (y) => shade(y, 1.3));
}

export function makeKelp(seed = 1, height = 3): BufferGeometry {
  const rand = rng(seed);
  const parts: BufferGeometry[] = [];
  const blades = 3 + Math.floor(rand() * 3);
  for (let i = 0; i < blades; i++) {
    const h = height * (0.6 + rand() * 0.5);
    const blade = new PlaneGeometry(0.22 + rand() * 0.1, h, 1, 10).translate(0, h / 2, 0);
    const p = blade.getAttribute("position") as BufferAttribute;
    for (let k = 0; k < p.count; k++) {
      const t = p.getY(k) / h;
      p.setX(k, p.getX(k) * (1 - t * 0.6) + Math.sin(t * 5 + i) * 0.12 * t);
    }
    blade.rotateY(rand() * Math.PI);
    blade.translate((rand() - 0.5) * 0.35, 0, (rand() - 0.5) * 0.35);
    blade.computeVertexNormals();
    parts.push(blade);
  }
  return merged(parts);
}

export function makeLavaRock(seed = 1, size = 1): BufferGeometry {
  const rand = rng(seed);
  const g = jitter(new DodecahedronGeometry(size, 3), rand, 0.18, 2.1 + rand(), 0.15);
  g.scale(1 + rand() * 0.4, 0.55 + rand() * 0.3, 1 + rand() * 0.4);
  const box = new Vector3();
  g.computeBoundingBox();
  g.boundingBox!.getSize(box);
  g.translate(0, box.y * 0.38, 0);
  g.computeVertexNormals();
  return setGlow(g, (x, y, z, _nx, ny) => {
    const crack = Math.abs(Math.sin(x * 5.3 + z * 3.7) * Math.sin(z * 4.1 - x * 2.3 + y * 3));
    return (crack < 0.05 ? 1 - crack / 0.05 : 0) * (ny < 0.7 ? 1 : 0.6) + (y < size * 0.06 ? 0.4 : 0);
  });
}

export function makeObsidian(seed = 1, height = 1.6): BufferGeometry {
  const rand = rng(seed);
  const parts: BufferGeometry[] = [];
  const shards = 3 + Math.floor(rand() * 4);
  for (let i = 0; i < shards; i++) {
    const h = height * (0.45 + rand() * 0.7);
    const shard = new OctahedronGeometry(0.5, 0);
    shard.scale(0.28 + rand() * 0.2, h, 0.24 + rand() * 0.2);
    shard.rotateX((rand() - 0.5) * 0.5);
    shard.rotateZ((rand() - 0.5) * 0.6);
    shard.translate((rand() - 0.5) * 0.7, h * 0.4, (rand() - 0.5) * 0.7);
    parts.push(shard);
  }
  const g = merged(parts);
  g.computeVertexNormals();
  return setGlow(g, () => 0);
}

function magmaTexture(color: string, seed: number): CanvasTexture {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const g = canvas.getContext("2d")!;
  const rand = rng(seed);
  const hot = new Color(color);
  const bright = hot.clone().lerp(new Color("#fff2a0"), 0.6);
  const crust = hot.clone().multiplyScalar(0.18);
  g.fillStyle = `#${hot.getHexString()}`;
  g.fillRect(0, 0, size, size);
  for (let i = 0; i < 90; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 6 + rand() * 22;
    for (const [dx, dy] of [[0, 0], [size, 0], [-size, 0], [0, size], [0, -size]]) {
      const grad = g.createRadialGradient(x + dx!, y + dy!, 0, x + dx!, y + dy!, r);
      const c = rand() < 0.55 ? crust : bright;
      grad.addColorStop(0, `#${c.getHexString()}`);
      grad.addColorStop(1, `rgba(${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)},0)`);
      g.fillStyle = grad;
      g.beginPath();
      g.arc(x + dx!, y + dy!, r, 0, Math.PI * 2);
      g.fill();
    }
  }
  const t = new CanvasTexture(canvas);
  t.colorSpace = SRGBColorSpace;
  t.wrapS = t.wrapT = RepeatWrapping;
  return t;
}

function magmaDisc(rand: Rand, radius: number): BufferGeometry {
  const disc = new CircleGeometry(radius, 28);
  const p = disc.getAttribute("position") as BufferAttribute;
  const uv = disc.getAttribute("uv") as BufferAttribute;
  for (let i = 1; i < p.count; i++) {
    const k = 0.82 + rand() * 0.22;
    p.setXY(i, p.getX(i) * k, p.getY(i) * k);
  }
  for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i), p.getY(i));
  return disc.rotateX(-Math.PI / 2);
}

export function makeMagmaPool(seed = 1, radius = 2.2, color = "#ff6a1a"): { mesh: Mesh; update(dt: number): void } {
  const rand = rng(seed);
  const disc = magmaDisc(rand, radius);
  const map = magmaTexture(color, seed);
  map.repeat.set(0.35, 0.35);
  const material = new MeshStandardMaterial({ color: "#000000", emissive: new Color("#ffffff"), emissiveMap: map, emissiveIntensity: 2, roughness: 0.6 });
  const mesh = named(new Mesh(disc, material), "magma-pool");
  mesh.position.y = 0.04;
  let t = rand() * 10;
  return {
    mesh,
    update(dt) {
      t += dt;
      map.offset.set(Math.sin(t * 0.13) * 0.2, t * 0.04);
      material.emissiveIntensity = 1.8 + Math.sin(t * 2.1) * 0.3;
    },
  };
}

function glowMaterial(base: MeshStandardMaterial, glow: string): MeshStandardMaterial {
  base.emissive = new Color(glow);
  base.emissiveIntensity = 1.6;
  base.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nattribute float glow;\nvarying float vGlow;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvGlow = glow;");
    shader.fragmentShader = shader.fragmentShader.replace("#include <common>", "#include <common>\nvarying float vGlow;").replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance *= vGlow;");
  };
  base.customProgramCacheKey = () => "gs-biome-glow";
  return base;
}

function selfLit(base: MeshStandardMaterial, amount: number): MeshStandardMaterial {
  base.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * ${amount.toFixed(2)};`);
  };
  base.customProgramCacheKey = () => `gs-biome-lit-${amount.toFixed(2)}`;
  return base;
}

function swayMaterial(color: string, time: { value: number }): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ color, roughness: 0.75, side: DoubleSide });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = time;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nuniform float uTime;")
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
float phase = 0.0;
#ifdef USE_INSTANCING
phase = instanceMatrix[3].x * 0.37 + instanceMatrix[3].z * 0.23;
#endif
float bend = transformed.y * transformed.y * 0.035;
transformed.x += sin(uTime * 1.3 + phase + transformed.y * 0.7) * bend;
transformed.z += cos(uTime * 1.1 + phase * 1.3 + transformed.y * 0.5) * bend * 0.6;`,
      );
  };
  material.customProgramCacheKey = () => "gs-biome-sway";
  return material;
}

const BUBBLE_VERTEX = `
uniform float uTime; uniform float uHeight; uniform float uSize;
attribute float seed;
varying float vFade;
void main() {
  vec3 p = position;
  float rise = mod(seed * uHeight + uTime * (0.9 + fract(seed * 7.3) * 1.2), uHeight);
  p.y += rise;
  p.x += sin(uTime * 2.0 + seed * 40.0) * 0.12;
  p.z += cos(uTime * 1.7 + seed * 23.0) * 0.12;
  vFade = smoothstep(0.0, 0.1, rise / uHeight) * (1.0 - smoothstep(0.75, 1.0, rise / uHeight));
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_PointSize = uSize * (0.6 + fract(seed * 13.1)) * (300.0 / -mv.z);
  gl_Position = projectionMatrix * mv;
}`;

const BUBBLE_FRAGMENT = `
uniform vec3 uColor;
varying float vFade;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c);
  if (d > 0.5) discard;
  float ring = smoothstep(0.5, 0.38, d) * (0.35 + smoothstep(0.3, 0.48, d) * 0.65);
  float shine = smoothstep(0.16, 0.0, length(c - vec2(-0.14, -0.14)));
  gl_FragColor = vec4(uColor, (ring + shine) * vFade * 0.85);
}`;

export function makeBubbleColumn(columns: { x: number; y: number; z: number }[], options: { height?: number; perColumn?: number; color?: string; size?: number } = {}): { points: Points; time: { value: number }; count: number } {
  const per = options.perColumn ?? 14;
  const positions = new Float32Array(columns.length * per * 3);
  const seeds = new Float32Array(columns.length * per);
  let i = 0;
  const rand = rng(columns.length * 31 + per);
  for (const c of columns) {
    for (let k = 0; k < per; k++) {
      positions.set([c.x + (rand() - 0.5) * 0.3, c.y, c.z + (rand() - 0.5) * 0.3], i * 3);
      seeds[i] = rand();
      i++;
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  geometry.setAttribute("seed", new BufferAttribute(seeds, 1));
  const time = { value: 0 };
  const material = new ShaderMaterial({
    uniforms: { uTime: time, uHeight: { value: options.height ?? 6 }, uSize: { value: options.size ?? 0.22 }, uColor: { value: new Color(options.color ?? "#d8f6ff") } },
    vertexShader: BUBBLE_VERTEX,
    fragmentShader: BUBBLE_FRAGMENT,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  });
  const points = named(new Points(geometry, material), "bubbles");
  points.frustumCulled = false;
  return { points, time, count: i };
}

type Variant = { geometry: BufferGeometry; material: Material; weight: number; scale: [number, number]; radius: number; sink?: number; tint?: string[] };

const DENSITY: Record<QualityTier, number> = { low: 0.55, med: 0.8, high: 1 };
const VARIANTS = new Map<string, { variants: Variant[]; time: { value: number } }>();
const CACHED = new Set<BufferGeometry>();

function variantsFor(kind: BiomeKind, colors: BiomeColors, time: { value: number }, seed: number): Variant[] {
  if (kind === "underwater") {
    const coral = selfLit(new MeshStandardMaterial({ vertexColors: true, roughness: 0.7 }), 0.28);
    const glowCoral = glowMaterial(new MeshStandardMaterial({ vertexColors: true, roughness: 0.6 }), colors.glow);
    glowCoral.emissiveIntensity = 0.7;
    const tube = makeCoral(seed + 3, "tube", "#ffffff");
    setGlow(tube, (_x, y, _z, _nx, ny) => (y > 0.45 && ny > 0.5 ? 1 : 0));
    const rock = new MeshStandardMaterial({ color: colors.rock, roughness: 0.95, flatShading: true });
    const rockGeo = makeLavaRock(seed + 9, 0.7);
    rockGeo.deleteAttribute("glow");
    return [
      { geometry: makeCoral(seed, "branch", "#ffffff"), material: coral, weight: 3, scale: [1, 2], radius: 0.7, tint: colors.coral },
      { geometry: makeCoral(seed + 1, "fan", "#ffffff"), material: coral, weight: 2, scale: [1.1, 2], radius: 0.7, tint: colors.coral },
      { geometry: makeCoral(seed + 2, "brain", "#ffffff"), material: coral, weight: 2, scale: [0.8, 1.6], radius: 0.8, tint: colors.coral },
      { geometry: tube, material: glowCoral, weight: 2, scale: [1, 1.7], radius: 0.5, tint: colors.coral },
      { geometry: makeKelp(seed + 4, 3.4), material: swayMaterial(colors.kelp, time), weight: 4, scale: [0.8, 1.5], radius: 0.4 },
      { geometry: rockGeo, material: rock, weight: 1.5, scale: [0.6, 1.6], radius: 0.9, sink: 0.15 },
    ];
  }
  const rock = glowMaterial(new MeshStandardMaterial({ color: colors.rock, roughness: 0.92, flatShading: true }), colors.glow);
  const obsidian = new MeshStandardMaterial({ color: colors.obsidian, roughness: 0.22, metalness: 0.15, flatShading: true, emissive: new Color(colors.glow), emissiveIntensity: 0.025 });
  return [
    { geometry: makeLavaRock(seed, 1), material: rock, weight: 4, scale: [0.5, 1.6], radius: 1, sink: 0.12 },
    { geometry: makeLavaRock(seed + 1, 0.8), material: rock, weight: 3, scale: [0.4, 1.2], radius: 0.8, sink: 0.1 },
    { geometry: makeObsidian(seed + 2, 2.2), material: obsidian, weight: 3, scale: [1, 2], radius: 0.9 },
    { geometry: makeObsidian(seed + 3, 1.4), material: obsidian, weight: 2, scale: [0.9, 1.6], radius: 0.7 },
  ];
}

export function createBiome(parent: Object3D, options: BiomeOptions): Biome {
  const colors: BiomeColors = { ...BIOME_COLORS[options.kind], ...options.colors };
  const seed = options.seed ?? 7;
  const rand = rng(seed);
  const key = `${options.kind}|${seed}|${JSON.stringify(colors)}`;
  let shared = VARIANTS.get(key);
  if (!shared) {
    const sharedTime = { value: 0 };
    shared = { variants: variantsFor(options.kind, colors, sharedTime, seed), time: sharedTime };
    for (const v of shared.variants) CACHED.add(v.geometry);
    VARIANTS.set(key, shared);
  }
  const time = shared.time;
  const group = named(new Group(), `biome-${options.kind}`);
  const a = options.area;
  const size = Math.max(1, (a.maxX - a.minX) * (a.maxZ - a.minZ));
  const density = (options.density ?? 1) * DENSITY[options.quality ?? "high"];
  const total = Math.min(900, Math.round(size * 0.02 * density));
  const scale = options.scale ?? 1;
  const ground = options.ground ?? (() => 0);
  const repeat = options.repeatZ && options.repeatZ > 0 ? options.repeatZ : 0;
  const copies = repeat ? Math.max(1, Math.ceil((a.maxZ - a.minZ) / repeat)) : 1;
  const span = repeat ? repeat : a.maxZ - a.minZ;
  const variants = shared.variants;
  const weights = variants.reduce((s, v) => s + v.weight, 0);
  const placed: { v: number; x: number; z: number; s: number; yaw: number; tint: Color | null }[] = [];
  const perCopy = Math.round(total / copies);
  for (let tries = 0; placed.length < perCopy && tries < perCopy * 6; tries++) {
    let r = rand() * weights;
    let v = 0;
    while (v < variants.length - 1 && r > variants[v]!.weight) r -= variants[v++]!.weight;
    const variant = variants[v]!;
    const s = (variant.scale[0] + rand() * (variant.scale[1] - variant.scale[0])) * scale;
    const x = a.minX + rand() * (a.maxX - a.minX);
    const z = a.minZ + rand() * span;
    if (options.avoid?.(x, z, variant.radius * s)) continue;
    const tint = variant.tint ? new Color(variant.tint[Math.floor(rand() * variant.tint.length)]!) : null;
    placed.push({ v, x, z, s, yaw: rand() * Math.PI * 2, tint });
  }
  const m = new Matrix4();
  const q = new Quaternion();
  const pos = new Vector3();
  const scl = new Vector3();
  let count = 0;
  variants.forEach((variant, index) => {
    const mine = placed.filter((p) => p.v === index);
    if (!mine.length) return;
    const mesh = named(new InstancedMesh(variant.geometry, variant.material, mine.length * copies), `${options.kind}-${index}`);
    let i = 0;
    for (let c = 0; c < copies; c++) {
      for (const p of mine) {
        const z = p.z + c * span;
        pos.set(p.x, ground(p.x, z) - (variant.sink ?? 0) * p.s, z);
        q.setFromAxisAngle(up, p.yaw);
        scl.setScalar(p.s);
        mesh.setMatrixAt(i, m.compose(pos, q, scl));
        if (p.tint) mesh.setColorAt(i, p.tint);
        i++;
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    mesh.receiveShadow = true;
    if (repeat) mesh.frustumCulled = false;
    group.add(mesh);
    count += i;
  });
  const pools: { update(dt: number): void }[] = [];
  let bubbles: ReturnType<typeof makeBubbleColumn> | null = null;
  if (options.kind === "underwater" && options.bubbles !== false) {
    const columns: { x: number; y: number; z: number }[] = [];
    const want = Math.max(2, Math.round(total / 18));
    for (let tries = 0; columns.length < want && tries < want * 8; tries++) {
      const x = a.minX + rand() * (a.maxX - a.minX);
      const z = a.minZ + rand() * span;
      if (options.avoid?.(x, z, 0.4)) continue;
      for (let c = 0; c < copies; c++) columns.push({ x, y: ground(x, z + c * span), z: z + c * span });
    }
    bubbles = makeBubbleColumn(columns, { color: colors.bubbles, height: 7 * scale, perColumn: options.quality === "low" ? 8 : 14 });
    group.add(bubbles.points);
    count += bubbles.count;
  } else if (options.kind === "lava" && options.pools !== false) {
    const want = Math.max(1, Math.round(perCopy / 18));
    const discs: BufferGeometry[] = [];
    const halos: BufferGeometry[] = [];
    const rims: Matrix4[] = [];
    for (let tries = 0, made = 0; made < want && tries < want * 10; tries++) {
      const radius = (1.4 + rand() * 1.6) * scale;
      const x = a.minX + rand() * (a.maxX - a.minX);
      const z = a.minZ + rand() * span;
      if (options.avoid?.(x, z, radius + 0.6)) continue;
      made++;
      for (let c = 0; c < copies; c++) {
        const cz = z + c * span;
        const y = ground(x, cz);
        discs.push(magmaDisc(rand, radius).translate(x, y + 0.04, cz));
        halos.push(new CircleGeometry(radius * 1.35, 20).rotateX(-Math.PI / 2).translate(x, y + 0.06, cz));
        for (let k = 0; k < 9; k++) {
          const ang = (k / 9) * Math.PI * 2 + rand() * 0.4;
          pos.set(x + Math.cos(ang) * radius * 0.95, y - 0.05, cz + Math.sin(ang) * radius * 0.95);
          q.setFromAxisAngle(up, rand() * Math.PI * 2);
          scl.setScalar((0.7 + rand() * 0.8) * scale);
          rims.push(new Matrix4().compose(pos, q, scl));
        }
      }
    }
    if (discs.length) {
      const map = magmaTexture(colors.magma, seed);
      map.repeat.set(0.35, 0.35);
      const material = new MeshStandardMaterial({ color: "#000000", emissive: new Color("#ffffff"), emissiveMap: map, emissiveIntensity: 2, roughness: 0.6 });
      const pool = named(new Mesh(merged(discs), material), "magma-pools");
      const halo = named(new Mesh(merged(halos), new MeshBasicMaterial({ color: colors.magma, transparent: true, opacity: 0.22, blending: AdditiveBlending, depthWrite: false })), "magma-glow");
      const crustGeo = makeLavaRock(seed + 11, 0.35);
      crustGeo.deleteAttribute("glow");
      const rim = named(new InstancedMesh(crustGeo, new MeshStandardMaterial({ color: colors.rock, roughness: 0.95, flatShading: true }), rims.length), "magma-rim");
      rims.forEach((matrix, i) => rim.setMatrixAt(i, matrix));
      rim.computeBoundingSphere();
      for (const mesh of [pool, halo, rim]) {
        if (repeat) mesh.frustumCulled = false;
        group.add(mesh);
      }
      let t = rand() * 10;
      pools.push({
        update(dt) {
          t += dt;
          map.offset.set(Math.sin(t * 0.13) * 0.2, t * 0.04);
          material.emissiveIntensity = 1.8 + Math.sin(t * 2.1) * 0.3;
        },
      });
      count += discs.length + rims.length;
    }
  }
  parent.add(group);
  return {
    group,
    kind: options.kind,
    count,
    update(dt) {
      time.value += dt;
      if (bubbles) bubbles.time.value = time.value;
      for (const p of pools) p.update(dt);
    },
    follow(z) {
      if (!repeat) return;
      group.position.z = Math.floor(z / span) * span;
    },
    dispose() {
      parent.remove(group);
      group.traverse((o) => {
        const mesh = o as Mesh;
        if (mesh.geometry && !CACHED.has(mesh.geometry)) mesh.geometry.dispose();
      });
    },
  };
}
