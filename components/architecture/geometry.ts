import type { Box, Placement, Point, RoutedWire, Scene, Side, Wire } from "./types";

export const HEAD = 7;
const CORNER = 10;
export const LABEL_FONT = 14;
const LABEL_CHAR = 7.4;
const LABEL_PAD = 10;
export const LABEL_HEIGHT = 22;

export const wireId = (wire: Pick<Wire, "a" | "b">) => `${wire.a}>${wire.b}`;

const round = (value: number) => Math.round(value * 10) / 10;

export function sidePoint(box: Box, side: Side, at = 0.5): Point {
  if (side === "left") return { x: box.x, y: box.y + box.h * at };
  if (side === "right") return { x: box.x + box.w, y: box.y + box.h * at };
  if (side === "top") return { x: box.x + box.w * at, y: box.y };
  return { x: box.x + box.w * at, y: box.y + box.h };
}

const horizontal = (side: Side) => side === "left" || side === "right";

function overlap(a0: number, a1: number, b0: number, b1: number): [number, number] | null {
  const lo = Math.max(a0, b0);
  const hi = Math.min(a1, b1);
  return hi - lo >= 16 ? [lo, hi] : null;
}

function autoSides(a: Box, b: Box): { from: Side; to: Side; shared?: number } {
  const ys = overlap(a.y, a.y + a.h, b.y, b.y + b.h);
  if (ys) {
    const rightward = b.x >= a.x + a.w;
    return { from: rightward ? "right" : "left", to: rightward ? "left" : "right", shared: (ys[0] + ys[1]) / 2 };
  }
  const xs = overlap(a.x, a.x + a.w, b.x, b.x + b.w);
  if (xs) {
    const downward = b.y >= a.y + a.h;
    return { from: downward ? "bottom" : "top", to: downward ? "top" : "bottom", shared: (xs[0] + xs[1]) / 2 };
  }
  const rightward = b.x >= a.x + a.w;
  return { from: rightward ? "right" : "left", to: rightward ? "left" : "right" };
}

export function simplify(points: Point[]): Point[] {
  const unique = points.filter((p, i) => i === 0 || p.x !== points[i - 1].x || p.y !== points[i - 1].y);
  return unique.filter((p, i) => {
    if (i === 0 || i === unique.length - 1) return true;
    const a = unique[i - 1];
    const c = unique[i + 1];
    return !((a.x === p.x && p.x === c.x) || (a.y === p.y && p.y === c.y));
  });
}

export function wirePoints(a: Box, b: Box, wire: Wire): Point[] {
  const auto = autoSides(a, b);
  const from = wire.from ?? auto.from;
  const to = wire.to ?? auto.to;
  const sharedFits = wire.from === undefined && wire.to === undefined && auto.shared !== undefined;
  let start = sidePoint(a, from, wire.at);
  let end = sidePoint(b, to, wire.bt);
  if (sharedFits && wire.at === undefined && wire.bt === undefined) {
    if (horizontal(from)) {
      start = { x: start.x, y: auto.shared! };
      end = { x: end.x, y: auto.shared! };
    } else {
      start = { x: auto.shared!, y: start.y };
      end = { x: auto.shared!, y: end.y };
    }
  }
  const points: Point[] = [start];
  if (wire.via?.length) {
    let previous = start;
    let goHorizontal = horizontal(from);
    for (const target of [...wire.via, end]) {
      if (previous.x !== target.x && previous.y !== target.y) {
        points.push(goHorizontal ? { x: target.x, y: previous.y } : { x: previous.x, y: target.y });
      }
      points.push(target);
      goHorizontal = previous.x === target.x ? true : previous.y === target.y ? false : !goHorizontal;
      previous = target;
    }
    return simplify(points);
  }
  if (horizontal(from) && horizontal(to)) {
    if (start.y !== end.y) {
      const mid = wire.mid ?? (start.x + end.x) / 2;
      points.push({ x: mid, y: start.y }, { x: mid, y: end.y });
    }
  } else if (!horizontal(from) && !horizontal(to)) {
    if (start.x !== end.x) {
      const mid = wire.mid ?? (start.y + end.y) / 2;
      points.push({ x: start.x, y: mid }, { x: end.x, y: mid });
    }
  } else if (horizontal(from)) {
    points.push({ x: end.x, y: start.y });
  } else {
    points.push({ x: start.x, y: end.y });
  }
  points.push(end);
  return simplify(points);
}

export function polylineLength(points: Point[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += Math.abs(points[i].x - points[i - 1].x) + Math.abs(points[i].y - points[i - 1].y);
  return total;
}

export function pointAlong(points: Point[], distance: number): Point {
  if (distance <= 0) return points[0];
  let left = distance;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const segment = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
    if (left <= segment) {
      const t = segment === 0 ? 0 : left / segment;
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    }
    left -= segment;
  }
  return points[points.length - 1];
}

export function trimEnd(points: Point[], by: number): Point[] {
  const out = points.map((p) => ({ ...p }));
  const last = out[out.length - 1];
  const prev = out[out.length - 2];
  const dx = Math.sign(last.x - prev.x);
  const dy = Math.sign(last.y - prev.y);
  last.x -= dx * by;
  last.y -= dy * by;
  return out;
}

export function roundedPath(points: Point[], corner = CORNER): string {
  if (points.length === 0) return "";
  let d = `M${round(points[0].x)} ${round(points[0].y)}`;
  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1];
    const p = points[i];
    const next = points[i + 1];
    const inLength = Math.abs(p.x - prev.x) + Math.abs(p.y - prev.y);
    const outLength = Math.abs(next.x - p.x) + Math.abs(next.y - p.y);
    const r = Math.min(corner, inLength / 2, outLength / 2);
    const before = { x: p.x - Math.sign(p.x - prev.x) * r, y: p.y - Math.sign(p.y - prev.y) * r };
    const after = { x: p.x + Math.sign(next.x - p.x) * r, y: p.y + Math.sign(next.y - p.y) * r };
    d += `L${round(before.x)} ${round(before.y)}Q${round(p.x)} ${round(p.y)} ${round(after.x)} ${round(after.y)}`;
  }
  const last = points[points.length - 1];
  return `${d}L${round(last.x)} ${round(last.y)}`;
}

export function arrowHead(points: Point[], size = HEAD): string {
  const tip = points[points.length - 1];
  const prev = points[points.length - 2];
  const dx = Math.sign(tip.x - prev.x);
  const dy = Math.sign(tip.y - prev.y);
  const base = { x: tip.x - dx * size, y: tip.y - dy * size };
  const half = size * 0.6;
  const left = { x: base.x - dy * half, y: base.y + dx * half };
  const right = { x: base.x + dy * half, y: base.y - dx * half };
  return `M${round(left.x)} ${round(left.y)}L${round(tip.x)} ${round(tip.y)}L${round(right.x)} ${round(right.y)}Z`;
}

export function labelWidth(text: string): number {
  return Math.round(text.length * LABEL_CHAR + LABEL_PAD * 2);
}

export function labelBox(points: Point[], text: string, at?: number): Box {
  let best = { a: points[0], b: points[1], length: -1 };
  if (at === undefined) {
    for (let i = 1; i < points.length; i++) {
      const length = Math.abs(points[i].x - points[i - 1].x) + Math.abs(points[i].y - points[i - 1].y);
      if (length > best.length) best = { a: points[i - 1], b: points[i], length };
    }
  }
  const center =
    at === undefined ? { x: (best.a.x + best.b.x) / 2, y: (best.a.y + best.b.y) / 2 } : pointAlong(points, polylineLength(points) * at);
  const w = labelWidth(text);
  return { x: center.x - w / 2, y: center.y - LABEL_HEIGHT / 2, w, h: LABEL_HEIGHT };
}

export function placementOf(scene: Scene, id: string): Placement {
  const found = scene.parts.find((p) => p.id === id);
  if (!found) throw new Error(`Scene "${scene.id}" has no part "${id}"`);
  return found;
}

export function routeScene(scene: Scene): RoutedWire[] {
  return scene.wires.map((wire) => {
    const a = placementOf(scene, wire.a);
    const b = placementOf(scene, wire.b);
    const raw = wirePoints(a, b, wire);
    const points = trimEnd(raw, 2);
    const drawn = wire.both ? trimEnd([...points].reverse(), 2).reverse() : points;
    return {
      ...wire,
      id: wireId(wire),
      points: drawn,
      path: roundedPath(drawn),
      length: polylineLength(drawn),
      head: arrowHead(drawn),
      tail: wire.both ? arrowHead([...drawn].reverse()) : undefined,
      labelBox: wire.label ? labelBox(drawn, wire.label, wire.labelAt) : undefined,
    };
  });
}

export function boxesOverlap(a: Box, b: Box, margin = 0): boolean {
  return a.x < b.x + b.w + margin && b.x < a.x + a.w + margin && a.y < b.y + b.h + margin && b.y < a.y + a.h + margin;
}

export function segmentHitsBox(p: Point, q: Point, box: Box, inset = 2): boolean {
  const x0 = box.x + inset;
  const x1 = box.x + box.w - inset;
  const y0 = box.y + inset;
  const y1 = box.y + box.h - inset;
  if (p.y === q.y) {
    const lo = Math.min(p.x, q.x);
    const hi = Math.max(p.x, q.x);
    return p.y > y0 && p.y < y1 && hi > x0 && lo < x1;
  }
  const lo = Math.min(p.y, q.y);
  const hi = Math.max(p.y, q.y);
  return p.x > x0 && p.x < x1 && hi > y0 && lo < y1;
}

export function segmentsCross(p1: Point, p2: Point, q1: Point, q2: Point): boolean {
  const pHorizontal = p1.y === p2.y;
  const qHorizontal = q1.y === q2.y;
  if (pHorizontal === qHorizontal) return false;
  const [h1, h2, v1, v2] = pHorizontal ? [p1, p2, q1, q2] : [q1, q2, p1, p2];
  const x = v1.x;
  const y = h1.y;
  const within = (value: number, a: number, b: number) => value > Math.min(a, b) + 0.5 && value < Math.max(a, b) - 0.5;
  return within(x, h1.x, h2.x) && within(y, v1.y, v2.y);
}

export function sceneProblems(scene: Scene, width: number, height: number): string[] {
  const problems: string[] = [];
  const routed = routeScene(scene);
  for (const part of scene.parts) {
    if (part.x < 0 || part.y < 0 || part.x + part.w > width || part.y + part.h > height) problems.push(`${part.id} is outside`);
  }
  for (const band of scene.bands) {
    if (band.x < 0 || band.y < 0 || band.x + band.w > width || band.y + band.h > height) problems.push(`band ${band.id} is outside`);
  }
  scene.parts.forEach((a, i) =>
    scene.parts.slice(i + 1).forEach((b) => {
      if (boxesOverlap(a, b, 8)) problems.push(`${a.id} overlaps ${b.id}`);
    }),
  );
  for (const wire of routed) {
    for (let i = 1; i < wire.points.length; i++) {
      for (const part of scene.parts) {
        if (part.id === wire.a || part.id === wire.b) continue;
        if (segmentHitsBox(wire.points[i - 1], wire.points[i], part, -6)) problems.push(`${wire.id} runs through ${part.id}`);
      }
    }
    if (wire.labelBox) {
      for (const part of scene.parts) if (boxesOverlap(wire.labelBox, part, 2)) problems.push(`label of ${wire.id} covers ${part.id}`);
      if (wire.labelBox.x < 0 || wire.labelBox.x + wire.labelBox.w > width) problems.push(`label of ${wire.id} is outside`);
    }
  }
  routed.forEach((w, i) =>
    routed.slice(i + 1).forEach((v) => {
      for (let s = 1; s < w.points.length; s++) {
        for (let t = 1; t < v.points.length; t++) {
          if (segmentsCross(w.points[s - 1], w.points[s], v.points[t - 1], v.points[t])) problems.push(`${w.id} crosses ${v.id}`);
        }
      }
      if (w.labelBox && v.labelBox && boxesOverlap(w.labelBox, v.labelBox, 2)) problems.push(`labels of ${w.id} and ${v.id} touch`);
      if (w.labelBox) {
        for (let t = 1; t < v.points.length; t++) if (segmentHitsBox(v.points[t - 1], v.points[t], w.labelBox, 0)) problems.push(`${v.id} runs under the label of ${w.id}`);
      }
      if (v.labelBox) {
        for (let s = 1; s < w.points.length; s++) if (segmentHitsBox(w.points[s - 1], w.points[s], v.labelBox, 0)) problems.push(`${w.id} runs under the label of ${v.id}`);
      }
    }),
  );
  for (const note of scene.notes ?? []) {
    const box = { x: note.x, y: note.y - 16, w: labelWidth(note.text), h: 22 };
    for (const part of scene.parts) if (boxesOverlap(box, part)) problems.push(`note "${note.text}" covers ${part.id}`);
  }
  return problems;
}

export function findWire(routed: RoutedWire[], from: string, to: string): { wire: RoutedWire; reverse: boolean } | null {
  const forward = routed.find((w) => w.a === from && w.b === to);
  if (forward) return { wire: forward, reverse: false };
  const backward = routed.find((w) => w.a === to && w.b === from);
  return backward ? { wire: backward, reverse: true } : null;
}
