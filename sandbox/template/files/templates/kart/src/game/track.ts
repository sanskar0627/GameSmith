import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  DoubleSide,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  RepeatWrapping,
  SRGBColorSpace,
  type Scene,
} from "three";

import { makeNoiseTexture, named } from "../kit";
import { CONFIG } from "./config";
import { buildLayout, indexAt, type TrackLayout } from "./layout";
import { THEME } from "./theme";

const C = THEME.track;

function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, repeatX = 1, repeatY = 1): CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext("2d")!);
  const tex = new CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function asphaltTexture(): CanvasTexture {
  return canvasTexture(256, 256, (g) => {
    g.fillStyle = C.asphalt;
    g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 2600; i++) {
      g.fillStyle = Math.random() < 0.5 ? C.asphaltDetail : "rgba(255,255,255,0.05)";
      const r = Math.random() * 1.6 + 0.4;
      g.fillRect(Math.random() * 256, Math.random() * 256, r, r);
    }
    g.fillStyle = C.line;
    g.fillRect(6, 0, 7, 256);
    g.fillRect(243, 0, 7, 256);
    g.globalAlpha = 0.18;
    g.fillStyle = "#000";
    g.fillRect(70, 0, 22, 256);
    g.fillRect(164, 0, 22, 256);
  });
}

function stripes(a: string, b: string, count: number, w = 64, h = 256): CanvasTexture {
  return canvasTexture(w, h, (g) => {
    for (let i = 0; i < count; i++) {
      g.fillStyle = i % 2 ? b : a;
      g.fillRect(0, (h / count) * i, w, h / count);
    }
    g.fillStyle = "rgba(0,0,0,0.18)";
    g.fillRect(0, 0, w * 0.12, h);
  });
}

function wallTexture(): CanvasTexture {
  return canvasTexture(512, 64, (g) => {
    g.fillStyle = C.wallA;
    g.fillRect(0, 0, 512, 64);
    g.fillStyle = C.wallB;
    g.fillRect(0, 0, 512, 7);
    g.fillRect(0, 57, 512, 7);
    g.font = "900 30px 'Arial Black', Impact, sans-serif";
    g.textBaseline = "middle";
    g.fillStyle = C.wallB;
    g.fillText(THEME.title.toUpperCase(), 18, 33);
    g.fillStyle = C.curbA;
    g.beginPath();
    g.moveTo(380, 14);
    g.lineTo(420, 14);
    g.lineTo(400, 50);
    g.closePath();
    g.fill();
    g.fillRect(430, 14, 60, 36);
  });
}

function checkerTexture(): CanvasTexture {
  return canvasTexture(256, 64, (g) => {
    const cell = 16;
    for (let y = 0; y < 4; y++) for (let x = 0; x < 16; x++) {
      g.fillStyle = (x + y) % 2 ? C.startA : C.startB;
      g.fillRect(x * cell, y * cell, cell, cell);
    }
  });
}

function padTexture(): CanvasTexture {
  return canvasTexture(128, 256, (g) => {
    g.fillStyle = "rgba(0,0,0,0.35)";
    g.fillRect(0, 0, 128, 256);
    g.strokeStyle = C.padGlow;
    g.lineWidth = 18;
    g.lineJoin = "round";
    for (let i = 0; i < 2; i++) {
      const y = 70 + i * 128;
      g.beginPath();
      g.moveTo(18, y + 40);
      g.lineTo(64, y - 20);
      g.lineTo(110, y + 40);
      g.stroke();
    }
  });
}

type Rows = { lateral: number; y: number }[];

function ribbon(layout: TrackLayout, rows: Rows, vPerMeter: number, faceUp = true): BufferGeometry {
  const n = layout.count;
  const cols = rows.length;
  const positions = new Float32Array((n + 1) * cols * 3);
  const uvs = new Float32Array((n + 1) * cols * 2);
  for (let i = 0; i <= n; i++) {
    const k = i % n;
    const s = i === n ? layout.length : layout.s[k]!;
    for (let c = 0; c < cols; c++) {
      const r = rows[c]!;
      const o = (i * cols + c) * 3;
      positions[o] = layout.px[k]! + layout.nx[k]! * r.lateral;
      positions[o + 1] = r.y;
      positions[o + 2] = layout.pz[k]! + layout.nz[k]! * r.lateral;
      uvs[(i * cols + c) * 2] = c / (cols - 1);
      uvs[(i * cols + c) * 2 + 1] = s * vPerMeter;
    }
  }
  const index: number[] = [];
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < cols - 1; c++) {
      const a = i * cols + c;
      const b = a + cols;
      if (faceUp) index.push(a, b, a + 1, a + 1, b, b + 1);
      else index.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(positions, 3));
  g.setAttribute("uv", new BufferAttribute(uvs, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

function merge(geometries: BufferGeometry[]): BufferGeometry {
  let vertices = 0;
  let indices = 0;
  for (const g of geometries) {
    vertices += g.getAttribute("position").count;
    indices += g.index!.count;
  }
  const pos = new Float32Array(vertices * 3);
  const nor = new Float32Array(vertices * 3);
  const uv = new Float32Array(vertices * 2);
  const idx = new Uint32Array(indices);
  let v = 0;
  let k = 0;
  for (const g of geometries) {
    pos.set(g.getAttribute("position").array as Float32Array, v * 3);
    nor.set(g.getAttribute("normal").array as Float32Array, v * 3);
    uv.set(g.getAttribute("uv").array as Float32Array, v * 2);
    const gi = g.index!.array;
    for (let i = 0; i < gi.length; i++) idx[k + i] = gi[i]! + v;
    v += g.getAttribute("position").count;
    k += gi.length;
  }
  const out = new BufferGeometry();
  out.setAttribute("position", new BufferAttribute(pos, 3));
  out.setAttribute("normal", new BufferAttribute(nor, 3));
  out.setAttribute("uv", new BufferAttribute(uv, 2));
  out.setIndex(new BufferAttribute(idx, 1));
  return out;
}

export class Track {
  readonly layout: TrackLayout;
  readonly half: number;
  readonly wallLateral: number;
  readonly pads: { s: number; lateral: number }[];
  private padMaterial: MeshBasicMaterial | null = null;

  constructor(private readonly scene: Scene) {
    const t = CONFIG.track;
    this.layout = buildLayout(t.points, t.samples, t.width, CONFIG.ai.apex, CONFIG.ai.lineSmoothing);
    this.half = t.width / 2;
    this.wallLateral = this.half + t.curb + t.shoulder;
    this.pads = t.boostPads.map((p) => ({ s: p.at * this.layout.length, lateral: p.offset * this.half }));
  }

  build() {
    const L = this.layout;
    const t = CONFIG.track;
    const half = this.half;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < L.count; i++) {
      minX = Math.min(minX, L.px[i]!);
      maxX = Math.max(maxX, L.px[i]!);
      minZ = Math.min(minZ, L.pz[i]!);
      maxZ = Math.max(maxZ, L.pz[i]!);
    }
    const size = Math.max(maxX - minX, maxZ - minZ) + 700;
    const grassTex = makeNoiseTexture(C.grass, 0.16, size / 18, 3);
    const ground = named(new Mesh(new PlaneGeometry(size, size), new MeshStandardMaterial({ map: grassTex, roughness: 1, color: "#ffffff" })), "ground");
    ground.rotation.x = -Math.PI / 2;
    ground.position.set((minX + maxX) / 2, 0, (minZ + maxZ) / 2);
    ground.receiveShadow = true;
    this.scene.add(ground);

    const sandTex = makeNoiseTexture(C.sand, 0.12, 1, 5);
    sandTex.repeat.set(1, 1);
    const shoulders = merge([
      ribbon(L, [{ lateral: -this.wallLateral, y: 0.015 }, { lateral: -half - t.curb, y: 0.015 }], 1 / 10),
      ribbon(L, [{ lateral: half + t.curb, y: 0.015 }, { lateral: this.wallLateral, y: 0.015 }], 1 / 10),
    ]);
    const shoulderMesh = named(new Mesh(shoulders, new MeshStandardMaterial({ map: sandTex, roughness: 1 })), "runoff");
    shoulderMesh.receiveShadow = true;
    this.scene.add(shoulderMesh);

    const road = named(new Mesh(ribbon(L, [{ lateral: -half, y: 0.03 }, { lateral: half, y: 0.03 }], 1 / 14), new MeshStandardMaterial({ map: asphaltTexture(), roughness: 0.88, metalness: 0 })), "road");
    road.receiveShadow = true;
    this.scene.add(road);

    const curbs = merge([
      ribbon(L, [{ lateral: -half - t.curb, y: 0.02 }, { lateral: -half - t.curb * 0.35, y: 0.09 }, { lateral: -half, y: 0.05 }], 1 / 4),
      ribbon(L, [{ lateral: half, y: 0.05 }, { lateral: half + t.curb * 0.35, y: 0.09 }, { lateral: half + t.curb, y: 0.02 }], 1 / 4),
    ]);
    const curbMesh = named(new Mesh(curbs, new MeshStandardMaterial({ map: stripes(C.curbA, C.curbB, 2), roughness: 0.6 })), "curbs");
    curbMesh.receiveShadow = true;
    this.scene.add(curbMesh);

    const wallRows = (lat: number): Rows => [{ lateral: lat, y: 0 }, { lateral: lat, y: t.wallHeight }];
    const walls = merge([ribbon(L, wallRows(-this.wallLateral), 1 / 12, false), ribbon(L, wallRows(this.wallLateral), 1 / 12, true)]);
    const wallUv = walls.getAttribute("uv") as BufferAttribute;
    for (let i = 0; i < wallUv.count; i++) {
      const u = wallUv.getX(i);
      wallUv.setXY(i, wallUv.getY(i), u);
    }
    const wallTex = wallTexture();
    const wallMesh = named(new Mesh(walls, new MeshStandardMaterial({ map: wallTex, roughness: 0.55, side: DoubleSide })), "walls");
    this.scene.add(wallMesh);

    const startRows: Rows = [{ lateral: -half, y: 0.045 }, { lateral: half, y: 0.045 }];
    const start = new BufferGeometry();
    const i0 = 0;
    const a = startRows[0]!.lateral;
    const b = startRows[1]!.lateral;
    const depth = 1.6;
    const p = (lat: number, along: number) => [L.px[i0]! + L.nx[i0]! * lat + L.tx[i0]! * along, 0.045, L.pz[i0]! + L.nz[i0]! * lat + L.tz[i0]! * along];
    start.setAttribute("position", new BufferAttribute(new Float32Array([...p(a, -depth / 2), ...p(b, -depth / 2), ...p(a, depth / 2), ...p(b, depth / 2)]), 3));
    start.setAttribute("uv", new BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), 2));
    start.setIndex([0, 2, 1, 1, 2, 3]);
    start.computeVertexNormals();
    if (start.getAttribute("normal").getY(0) < 0) start.setIndex([0, 1, 2, 1, 3, 2]);
    start.computeVertexNormals();
    this.scene.add(named(new Mesh(start, new MeshStandardMaterial({ map: checkerTexture(), roughness: 0.7 })), "start-line"));

    const padGeos: BufferGeometry[] = [];
    for (const pad of this.pads) {
      const i = indexAt(L, pad.s);
      const len = t.padLength;
      const w = 4.2;
      const pts = (lat: number, along: number) => [L.px[i]! + L.nx[i]! * lat + L.tx[i]! * along, 0.06, L.pz[i]! + L.nz[i]! * lat + L.tz[i]! * along];
      const g = new BufferGeometry();
      g.setAttribute("position", new BufferAttribute(new Float32Array([...pts(pad.lateral - w / 2, 0), ...pts(pad.lateral + w / 2, 0), ...pts(pad.lateral - w / 2, len), ...pts(pad.lateral + w / 2, len)]), 3));
      g.setAttribute("uv", new BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), 2));
      g.setAttribute("normal", new BufferAttribute(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]), 3));
      const cross = (L.nx[i]! * L.tz[i]! - L.nz[i]! * L.tx[i]!) > 0;
      g.setIndex(cross ? [0, 1, 2, 1, 3, 2] : [0, 2, 1, 1, 2, 3]);
      padGeos.push(g);
    }
    if (padGeos.length) {
      const tex = padTexture();
      this.padMaterial = new MeshBasicMaterial({ map: tex, color: C.pad, transparent: true, depthWrite: false, side: DoubleSide });
      this.scene.add(named(new Mesh(merge(padGeos), this.padMaterial), "boost-pads"));
    }
  }

  update(dt: number) {
    if (this.padMaterial?.map) this.padMaterial.map.offset.y -= dt * 1.8;
  }
}
