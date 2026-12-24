import { BufferAttribute, Mesh, MeshStandardMaterial, PlaneGeometry, type ColorRepresentation } from "three";

import { rng } from "./random";

/**
 * Smooth noise and terrain meshes. `heightAt` lets games stand things on
 * the ground without raycasting.
 */
export function makeNoise2D(seed = 1) {
  const rand = rng(seed);
  const perm = new Uint8Array(512);
  const p = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [p[i], p[j]] = [p[j]!, p[i]!];
  }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255]!;
  const grad = (h: number, x: number, y: number) => ((h & 1) ? -x : x) + ((h & 2) ? -y : y);
  const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  /** Perlin noise, roughly -1..1. */
  return (x: number, y: number) => {
    const xi = Math.floor(x) & 255;
    const yi = Math.floor(y) & 255;
    const xf = x - Math.floor(x);
    const yf = y - Math.floor(y);
    const u = fade(xf);
    const v = fade(yf);
    const aa = perm[perm[xi]! + yi]!;
    const ab = perm[perm[xi]! + yi + 1]!;
    const ba = perm[perm[xi + 1]! + yi]!;
    const bb = perm[perm[xi + 1]! + yi + 1]!;
    const x1 = grad(aa, xf, yf) + u * (grad(ba, xf - 1, yf) - grad(aa, xf, yf));
    const x2 = grad(ab, xf, yf - 1) + u * (grad(bb, xf - 1, yf - 1) - grad(ab, xf, yf - 1));
    return x1 + v * (x2 - x1);
  };
}

export type TerrainOptions = {
  size?: number;
  segments?: number;
  height?: number;
  /** Noise frequency (lower = broader hills). */
  scale?: number;
  octaves?: number;
  seed?: number;
  color?: ColorRepresentation;
  flatShading?: boolean;
};

export function makeTerrain(options: TerrainOptions = {}) {
  const size = options.size ?? 120;
  const segments = options.segments ?? 96;
  const height = options.height ?? 6;
  const scale = options.scale ?? 0.04;
  const octaves = options.octaves ?? 3;
  const noise = makeNoise2D(options.seed ?? 1);
  const heightAt = (x: number, z: number) => {
    let h = 0;
    let amp = 1;
    let freq = scale;
    let norm = 0;
    for (let o = 0; o < octaves; o++) {
      h += noise(x * freq, z * freq) * amp;
      norm += amp;
      amp *= 0.5;
      freq *= 2;
    }
    return (h / norm) * height;
  };
  const geometry = new PlaneGeometry(size, size, segments, segments);
  geometry.rotateX(-Math.PI / 2);
  const pos = geometry.attributes.position as BufferAttribute;
  for (let i = 0; i < pos.count; i++) pos.setY(i, heightAt(pos.getX(i), pos.getZ(i)));
  geometry.computeVertexNormals();
  const mesh = new Mesh(
    geometry,
    new MeshStandardMaterial({ color: options.color ?? "#e8b07a", roughness: 1, flatShading: options.flatShading ?? false }),
  );
  mesh.receiveShadow = true;
  return { mesh, heightAt };
}
