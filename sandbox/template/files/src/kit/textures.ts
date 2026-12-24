import {
  BackSide,
  CanvasTexture,
  Color,
  DataTexture,
  Mesh,
  MeshBasicMaterial,
  NearestFilter,
  RedFormat,
  RepeatWrapping,
  SRGBColorSpace,
  type ColorRepresentation,
} from "three";

/**
 * Procedural textures and material helpers. Everything is made in code:
 * sandboxes have no network and games ship no image files.
 */

function canvas(size: number) {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  return { c, g: c.getContext("2d")! };
}

function finish(c: HTMLCanvasElement, repeat = 1) {
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.wrapS = t.wrapT = RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = 4;
  return t;
}

/** Glowing grid lines (synthwave floors, sci-fi arenas). Scroll with texture.offset. */
export function makeGridTexture(line: ColorRepresentation = "#ff2fd6", background: ColorRepresentation = "#12051f", cells = 8, repeat = 10) {
  const size = 512;
  const { c, g } = canvas(size);
  g.fillStyle = new Color(background).getStyle();
  g.fillRect(0, 0, size, size);
  g.strokeStyle = new Color(line).getStyle();
  g.shadowColor = g.strokeStyle;
  g.shadowBlur = 8;
  g.lineWidth = 3;
  const step = size / cells;
  for (let i = 0; i <= cells; i++) {
    g.beginPath();
    g.moveTo(i * step, 0);
    g.lineTo(i * step, size);
    g.moveTo(0, i * step);
    g.lineTo(size, i * step);
    g.stroke();
  }
  return finish(c, repeat);
}

/** Soft value noise (paper grain, sand, snow, stone). */
export function makeNoiseTexture(base: ColorRepresentation = "#ffffff", contrast = 0.12, repeat = 4, seed = 1) {
  const size = 256;
  const { c, g } = canvas(size);
  const col = new Color(base);
  const img = g.createImageData(size, size);
  let s = seed * 9301 + 49297;
  const rand = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  for (let i = 0; i < size * size; i++) {
    const n = 1 + (rand() - 0.5) * 2 * contrast;
    img.data[i * 4] = Math.min(255, col.r * 255 * n);
    img.data[i * 4 + 1] = Math.min(255, col.g * 255 * n);
    img.data[i * 4 + 2] = Math.min(255, col.b * 255 * n);
    img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return finish(c, repeat);
}

/** Bright caustic web for underwater floors (animate texture.offset slowly). */
export function makeCausticsTexture(color: ColorRepresentation = "#5ef2ff", background: ColorRepresentation = "#03263d", repeat = 6) {
  const size = 256;
  const { c, g } = canvas(size);
  g.fillStyle = new Color(background).getStyle();
  g.fillRect(0, 0, size, size);
  g.strokeStyle = new Color(color).getStyle();
  g.globalAlpha = 0.35;
  g.lineWidth = 2;
  for (let i = 0; i < 40; i++) {
    g.beginPath();
    const x = (i * 73) % size;
    const y = (i * 151) % size;
    g.ellipse(x, y, 20 + (i % 5) * 9, 12 + (i % 7) * 5, i, 0, Math.PI * 2);
    g.stroke();
  }
  return finish(c, repeat);
}

/** Stripes (candy, hazard tape, road edges). */
export function makeStripeTexture(a: ColorRepresentation, b: ColorRepresentation, stripes = 8, repeat = 1) {
  const size = 256;
  const { c, g } = canvas(size);
  for (let i = 0; i < stripes; i++) {
    g.fillStyle = new Color(i % 2 ? b : a).getStyle();
    g.fillRect((i * size) / stripes, 0, size / stripes + 1, size);
  }
  return finish(c, repeat);
}

/** Gradient map for MeshToonMaterial: `steps` hard bands of light. */
export function makeToonRamp(steps = 3) {
  const data = new Uint8Array(steps);
  for (let i = 0; i < steps; i++) data[i] = Math.round((i / Math.max(1, steps - 1)) * 255);
  const t = new DataTexture(data, steps, 1, RedFormat);
  t.minFilter = t.magFilter = NearestFilter;
  t.needsUpdate = true;
  return t;
}

/** A colour nudged in hue/lightness, for variety across many instances. */
export function jitterColor(color: ColorRepresentation, amount = 0.05, rand: () => number = Math.random) {
  return new Color(color).offsetHSL((rand() - 0.5) * amount, (rand() - 0.5) * amount, (rand() - 0.5) * amount * 2);
}

/** Inverted-hull outline for toon looks. Adds a child mesh and returns it. */
export function addOutline(mesh: Mesh, thickness = 0.04, color: ColorRepresentation = "#1b1b2f") {
  const outline = new Mesh(mesh.geometry, new MeshBasicMaterial({ color, side: BackSide }));
  outline.scale.setScalar(1 + thickness * 2);
  outline.raycast = () => {};
  mesh.add(outline);
  return outline;
}
