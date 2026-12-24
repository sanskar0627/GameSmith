export type TrackLayout = {
  count: number;
  length: number;
  width: number;
  px: Float32Array;
  pz: Float32Array;
  tx: Float32Array;
  tz: Float32Array;
  nx: Float32Array;
  nz: Float32Array;
  s: Float32Array;
  curvature: Float32Array;
  line: Float32Array;
};

export type TrackHit = { index: number; s: number; lateral: number; x: number; z: number; tx: number; tz: number };

function catmull(p0: number, p1: number, p2: number, p3: number, t0: number, t1: number, t2: number, t3: number, t: number): number {
  const a1 = t1 === t0 ? p1 : ((t1 - t) / (t1 - t0)) * p0 + ((t - t0) / (t1 - t0)) * p1;
  const a2 = ((t2 - t) / (t2 - t1)) * p1 + ((t - t1) / (t2 - t1)) * p2;
  const a3 = t3 === t2 ? p2 : ((t3 - t) / (t3 - t2)) * p2 + ((t - t2) / (t3 - t2)) * p3;
  const b1 = ((t2 - t) / (t2 - t0)) * a1 + ((t - t0) / (t2 - t0)) * a2;
  const b2 = ((t3 - t) / (t3 - t1)) * a2 + ((t - t1) / (t3 - t1)) * a3;
  return ((t2 - t) / (t2 - t1)) * b1 + ((t - t1) / (t2 - t1)) * b2;
}

function densePolyline(points: [number, number][], perSegment: number): [number, number][] {
  const n = points.length;
  const out: [number, number][] = [];
  const knot = (a: [number, number], b: [number, number]) => Math.max(1e-4, Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1])));
  for (let i = 0; i < n; i++) {
    const p0 = points[(i - 1 + n) % n]!;
    const p1 = points[i]!;
    const p2 = points[(i + 1) % n]!;
    const p3 = points[(i + 2) % n]!;
    const t0 = 0;
    const t1 = t0 + knot(p0, p1);
    const t2 = t1 + knot(p1, p2);
    const t3 = t2 + knot(p2, p3);
    for (let k = 0; k < perSegment; k++) {
      const t = t1 + ((t2 - t1) * k) / perSegment;
      out.push([catmull(p0[0], p1[0], p2[0], p3[0], t0, t1, t2, t3, t), catmull(p0[1], p1[1], p2[1], p3[1], t0, t1, t2, t3, t)]);
    }
  }
  return out;
}

export function buildLayout(points: [number, number][], samples: number, width: number, apex = 0.4, smoothing = 0.2): TrackLayout {
  const dense = densePolyline(points, 64);
  const cum = [0];
  for (let i = 1; i <= dense.length; i++) {
    const a = dense[i - 1]!;
    const b = dense[i % dense.length]!;
    cum.push(cum[i - 1]! + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const length = cum[dense.length]!;
  const count = samples;
  const px = new Float32Array(count);
  const pz = new Float32Array(count);
  const s = new Float32Array(count);
  let j = 0;
  for (let i = 0; i < count; i++) {
    const target = (length * i) / count;
    while (cum[j + 1]! < target) j++;
    const a = dense[j]!;
    const b = dense[(j + 1) % dense.length]!;
    const k = (target - cum[j]!) / Math.max(1e-6, cum[j + 1]! - cum[j]!);
    px[i] = a[0] + (b[0] - a[0]) * k;
    pz[i] = a[1] + (b[1] - a[1]) * k;
    s[i] = target;
  }
  const tx = new Float32Array(count);
  const tz = new Float32Array(count);
  const nx = new Float32Array(count);
  const nz = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const a = (i - 1 + count) % count;
    const b = (i + 1) % count;
    const dx = px[b]! - px[a]!;
    const dz = pz[b]! - pz[a]!;
    const len = Math.hypot(dx, dz) || 1;
    tx[i] = dx / len;
    tz[i] = dz / len;
    nx[i] = tz[i]!;
    nz[i] = -tx[i]!;
  }
  const curvature = new Float32Array(count);
  const step = length / count;
  for (let i = 0; i < count; i++) {
    const a = (i - 3 + count) % count;
    const b = (i + 3) % count;
    const cross = tx[a]! * tz[b]! - tz[a]! * tx[b]!;
    const dot = tx[a]! * tx[b]! + tz[a]! * tz[b]!;
    curvature[i] = Math.atan2(cross, dot) / (6 * step);
  }
  const layout: TrackLayout = { count, length, width, px, pz, tx, tz, nx, nz, s, curvature, line: new Float32Array(count) };
  layout.line = racingLine(layout, apex, smoothing);
  return layout;
}

export function racingLine(layout: TrackLayout, apex: number, smoothing: number): Float32Array {
  const { count, curvature, width } = layout;
  const half = width / 2;
  const raw = new Float32Array(count);
  let peak = 1e-6;
  for (let i = 0; i < count; i++) peak = Math.max(peak, Math.abs(curvature[i]!));
  for (let i = 0; i < count; i++) raw[i] = -Math.max(-1, Math.min(1, (curvature[i]! / peak) * 2.2)) * apex * half;
  const line = new Float32Array(count);
  const window = Math.max(1, Math.round(count * smoothing * 0.1));
  for (let i = 0; i < count; i++) {
    let sum = 0;
    for (let k = -window; k <= window; k++) sum += raw[(i + k + count) % count]!;
    line[i] = sum / (window * 2 + 1);
  }
  return line;
}

export function wrapIndex(layout: TrackLayout, i: number): number {
  return ((i % layout.count) + layout.count) % layout.count;
}

export function indexAt(layout: TrackLayout, distance: number): number {
  const s = ((distance % layout.length) + layout.length) % layout.length;
  return Math.min(layout.count - 1, Math.floor((s / layout.length) * layout.count));
}

export function project(layout: TrackLayout, x: number, z: number, hint = -1, out?: TrackHit): TrackHit {
  const { count, px, pz } = layout;
  let best = 0;
  let bestD = Infinity;
  if (hint >= 0) {
    const span = 40;
    for (let k = -span; k <= span; k++) {
      const i = (hint + k + count) % count;
      const d = (px[i]! - x) ** 2 + (pz[i]! - z) ** 2;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
  }
  if (hint < 0 || bestD > (layout.width * 2) ** 2) {
    for (let i = 0; i < count; i++) {
      const d = (px[i]! - x) ** 2 + (pz[i]! - z) ** 2;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
  }
  const i = best;
  const tX = layout.tx[i]!;
  const tZ = layout.tz[i]!;
  const dx = x - px[i]!;
  const dz = z - pz[i]!;
  const along = dx * tX + dz * tZ;
  const lateral = dx * layout.nx[i]! + dz * layout.nz[i]!;
  const hit = out ?? { index: 0, s: 0, lateral: 0, x: 0, z: 0, tx: 0, tz: 0 };
  hit.index = i;
  hit.s = (layout.s[i]! + along + layout.length) % layout.length;
  hit.lateral = lateral;
  hit.x = px[i]!;
  hit.z = pz[i]!;
  hit.tx = tX;
  hit.tz = tZ;
  return hit;
}

export function pointAt(layout: TrackLayout, distance: number, lateral: number): [number, number] {
  const i = indexAt(layout, distance);
  return [layout.px[i]! + layout.nx[i]! * lateral, layout.pz[i]! + layout.nz[i]! * lateral];
}

export function minSelfDistance(layout: TrackLayout, ignoreAlong: number): number {
  const { count, px, pz, s, length } = layout;
  let min = Infinity;
  for (let i = 0; i < count; i += 2) {
    for (let j = i + 2; j < count; j += 2) {
      const along = Math.abs(s[i]! - s[j]!);
      if (Math.min(along, length - along) < ignoreAlong) continue;
      min = Math.min(min, Math.hypot(px[i]! - px[j]!, pz[i]! - pz[j]!));
    }
  }
  return min;
}

export type Standing = { id: string; laps: number; s: number; finishedAt: number | null };

export function raceDistance(standing: Pick<Standing, "laps" | "s">, length: number): number {
  return standing.laps * length + standing.s;
}

export function rankStandings<T extends Standing>(list: T[], length: number): T[] {
  return [...list].sort((a, b) => {
    if (a.finishedAt !== null || b.finishedAt !== null) {
      if (a.finishedAt === null) return 1;
      if (b.finishedAt === null) return -1;
      return a.finishedAt - b.finishedAt;
    }
    return raceDistance(b, length) - raceDistance(a, length);
  });
}

export function rubberBand(gapMeters: number, band: { ahead: number; behind: number; maxSlow: number; maxFast: number }): number {
  if (gapMeters > 0) return 1 - Math.min(band.maxSlow, gapMeters * band.ahead);
  return 1 + Math.min(band.maxFast, -gapMeters * band.behind);
}

export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
}

export function formatTime(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds - m * 60;
  return `${m}:${s.toFixed(2).padStart(5, "0")}`;
}
