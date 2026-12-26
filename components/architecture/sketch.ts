import "server-only";

import rough from "roughjs";
import type { Options } from "roughjs/bin/core";

import { cubicOf, cubicPath, type Board, type BoardNode, type Point, type Rect } from "./board";

export type NodeSketch = { area: string; hatch: string; lines: string[] };
export type EdgeSketch = { line: string[]; heads: string[]; motion: string };
export type Sketch = {
  nodes: Record<string, NodeSketch>;
  edges: Record<string, EdgeSketch>;
  frames: Record<string, string>;
  note: NodeSketch;
  numbers: NodeSketch | null;
};

const pen = rough.generator();
const HATCH = "#0a0b0c";

function shorten(d: string): string {
  return d.replace(/(\.\d)\d+/g, "$1");
}

function strokes(d: string, seed: number, options: Options = {}): string[] {
  return pen
    .toPaths(pen.path(d, { roughness: 1.1, bowing: 1, seed, ...options }))
    .filter((p) => p.stroke !== "none" && p.stroke !== HATCH)
    .map((p) => shorten(p.d));
}

function hatching(d: string, seed: number, gap = 9): string {
  return pen
    .toPaths(pen.path(d, { seed, fill: HATCH, fillStyle: "hachure", hachureGap: gap, hachureAngle: -41, fillWeight: 1.1, roughness: 1.2, stroke: "none" }))
    .filter((p) => p.stroke === HATCH)
    .map((p) => shorten(p.d))
    .join(" ");
}

export function roundRect({ x, y, w, h }: Rect, r: number): string {
  return `M${x + r} ${y} L${x + w - r} ${y} Q${x + w} ${y} ${x + w} ${y + r} L${x + w} ${y + h - r} Q${x + w} ${y + h} ${x + w - r} ${y + h} L${x + r} ${y + h} Q${x} ${y + h} ${x} ${y + h - r} L${x} ${y + r} Q${x} ${y} ${x + r} ${y}`;
}

function cylinder({ x, y, w, h }: Rect): { area: string; parts: string[] } {
  const ry = 14;
  const top = y + ry;
  const bottom = y + h - ry;
  const k = ry * 1.33;
  const body = `M${x} ${top} L${x} ${bottom} C${x} ${bottom + k} ${x + w} ${bottom + k} ${x + w} ${bottom} L${x + w} ${top}`;
  const back = `C${x + w} ${top - k} ${x} ${top - k} ${x} ${top}`;
  const front = `M${x} ${top} C${x} ${top + k} ${x + w} ${top + k} ${x + w} ${top}`;
  return { area: `${body} ${back}Z`, parts: [body, `M${x + w} ${top} ${back}`, front] };
}

function person(n: BoardNode): { area: string; parts: string[] } {
  const cx = n.x + 50;
  const y = n.y + 8;
  const head = `M${cx + 20} ${y + 22} A20 20 0 1 1 ${cx + 19.9} ${y + 21}`;
  return {
    area: `${head}Z`,
    parts: [head, `M${cx} ${y + 42} L${cx} ${y + 86}`, `M${cx - 32} ${y + 60} L${cx + 32} ${y + 60}`, `M${cx - 24} ${y + 122} L${cx} ${y + 86} L${cx + 24} ${y + 122}`],
  };
}

function diamond({ x, y, w, h }: Rect): string {
  return `M${x + w / 2} ${y} L${x + w} ${y + h / 2} L${x + w / 2} ${y + h} L${x} ${y + h / 2} Z`;
}

function outline(n: BoardNode): { area: string; parts: string[]; hatch: boolean } {
  if (n.shape === "person") return { ...person(n), hatch: false };
  if (n.shape === "cylinder") return { ...cylinder(n), hatch: true };
  if (n.shape === "diamond") {
    const d = diamond(n);
    return { area: d, parts: [d], hatch: true };
  }
  if (n.shape === "stack") {
    const front = roundRect(n, 14);
    const behind = `M${n.x + 24} ${n.y - 10} L${n.x + n.w - 4} ${n.y - 10} Q${n.x + n.w + 10} ${n.y - 10} ${n.x + n.w + 10} ${n.y + 4} L${n.x + n.w + 10} ${n.y + n.h - 24}`;
    return { area: `${front}Z`, parts: [behind, front], hatch: true };
  }
  const box = roundRect(n, n.shape === "note" ? 4 : n.shape === "bar" ? 12 : 16);
  return { area: `${box}Z`, parts: [box], hatch: true };
}

function arrowHead(tip: Point, before: Point, seed: number): string[] {
  const angle = Math.atan2(tip[1] - before[1], tip[0] - before[0]);
  const wing = (turn: number) => `${tip[0] - 15 * Math.cos(angle + turn)} ${tip[1] - 15 * Math.sin(angle + turn)}`;
  return strokes(`M${wing(0.45)} L${tip[0]} ${tip[1]} L${wing(-0.45)}`, seed, { roughness: 0.7, disableMultiStroke: true });
}

function seedOf(id: string, salt: number): number {
  let h = salt;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) % 2_147_483;
  return h + 1;
}

export function drawBoard(board: Board): Sketch {
  const byId = new Map(board.nodes.map((n) => [n.id, n]));
  const nodes: Record<string, NodeSketch> = {};
  for (const n of board.nodes) {
    const { area, parts, hatch } = outline(n);
    nodes[n.id] = {
      area: shorten(area),
      hatch: hatch ? hatching(area, seedOf(n.id, 7), n.shape === "bar" ? 8 : 9) : "",
      lines: parts.flatMap((d, k) => strokes(d, seedOf(n.id, 11 + k))),
    };
  }
  const edges: Record<string, EdgeSketch> = {};
  for (const e of board.edges) {
    const curve = cubicOf(e, byId);
    const [a, b, c, d] = curve;
    edges[e.id] = {
      line: strokes(cubicPath(curve), seedOf(e.id, 3), { roughness: 0.8, disableMultiStroke: true }),
      heads: [...arrowHead(d, c, seedOf(e.id, 5)), ...(e.both ? arrowHead(a, b, seedOf(e.id, 9)) : [])],
      motion: cubicPath(curve),
    };
  }
  const frames: Record<string, string> = {};
  for (const f of board.frames) frames[f.id] = strokes(roundRect(f, 26), seedOf(f.id, 13), { roughness: 1.3, disableMultiStroke: true }).join(" ");
  const sticky = (rect: Rect, seed: number): NodeSketch => {
    const area = roundRect(rect, 3);
    return { area: `${area}Z`, hatch: "", lines: strokes(area, seed, { roughness: 0.9, disableMultiStroke: true }) };
  };
  return {
    nodes,
    edges,
    frames,
    note: sticky(board.note, 17),
    numbers: board.numbers ? sticky(board.numbers.at, 19) : null,
  };
}
