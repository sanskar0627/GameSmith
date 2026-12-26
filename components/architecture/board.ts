export type Tone = "blue" | "green" | "yellow" | "violet" | "orange" | "red" | "teal" | "grey";
export type Shape = "box" | "cylinder" | "person" | "bar" | "stack" | "diamond" | "note";
export type Side = "top" | "right" | "bottom" | "left";
export type Point = [number, number];
export type Rect = { x: number; y: number; w: number; h: number };

export type NodeDetail = {
  what: string;
  why: string;
  file?: string;
};

export type BoardNode = Rect & {
  id: string;
  shape: Shape;
  tone: Tone;
  title: string;
  sub?: string;
  detail: NodeDetail;
};

export type Corner = "top-left" | "top-right" | "bottom-left" | "bottom-right";

export type Frame = Rect & {
  id: string;
  title: string;
  corner: Corner;
};

export type Edge = {
  id: string;
  from: string;
  to: string;
  fromSide: Side;
  toSide: Side;
  fromAt?: number;
  toAt?: number;
  bend?: [Point, Point];
  label?: string;
  labelAt?: Point;
  both?: boolean;
};

export type Answer = { q: string; a: string };

export type Fact = { label: string; value: string };

export type Sticky = { at: Rect; title: string; lines: string[] };

export type Step = {
  id: string;
  title: string;
  adds: string[];
  path: string[];
  text: string[];
  how?: string[];
  facts?: Fact[];
  why: string;
  whyNot: Answer;
  fair: Answer;
  file: string;
};

export type Board = {
  id: string;
  tab: string;
  story: string;
  title: string;
  summary: string;
  ideas: string[];
  note: Rect;
  numbers?: Sticky;
  nodes: BoardNode[];
  frames: Frame[];
  edges: Edge[];
  steps: Step[];
};

export const TITLE_SIZE = 28;
export const SUB_SIZE = 19;
export const LABEL_SIZE = 19;
export const FRAME_SIZE = 20;
export const CHAR_WIDTH = 0.6;
const GLYPHS = " !\"#$%&'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~";
const GLYPH_WIDTHS = [40,31,37,78,72,93,72,22,44,40,52,55,26,41,27,56,66,43,70,61,58,62,64,56,64,63,26,30,55,55,55,47,83,68,76,63,78,71,66,78,57,54,57,61,54,77,63,77,70,77,74,62,86,73,59,79,63,56,83,47,59,50,51,67,60,58,55,50,60,54,50,55,57,24,33,53,22,66,53,60,54,54,41,54,55,55,52,69,59,53,57,50,30,54,67];
const ADVANCE = new Map([...GLYPHS].map((c, i) => [c, GLYPH_WIDTHS[i] / 100]));
export const BADGE_RADIUS = 15;
export const MIN_SCREEN_TEXT = 12;
export const BAR_LABEL_AT = 130;
export const BAR_LABEL_REACH = 260;
export const NOTE_TITLE_SIZE = 22;
export const NOTE_TEXT_SIZE = 21;
export const NUMBERS_TOP = 84;
export const NUMBERS_LINE = 30;

export function anchor(rect: Rect, side: Side, at = 0.5): Point {
  if (side === "top") return [rect.x + rect.w * at, rect.y];
  if (side === "bottom") return [rect.x + rect.w * at, rect.y + rect.h];
  if (side === "left") return [rect.x, rect.y + rect.h * at];
  return [rect.x + rect.w, rect.y + rect.h * at];
}

const NORMAL: Record<Side, Point> = { top: [0, -1], bottom: [0, 1], left: [-1, 0], right: [1, 0] };

export function cubicOf(edge: Edge, nodes: Map<string, BoardNode>): [Point, Point, Point, Point] {
  const from = nodes.get(edge.from);
  const to = nodes.get(edge.to);
  if (!from || !to) throw new Error(`edge ${edge.id} joins a missing node`);
  const a = anchor(from, edge.fromSide, edge.fromAt);
  const d = anchor(to, edge.toSide, edge.toAt);
  if (edge.bend) return [a, edge.bend[0], edge.bend[1], d];
  const reach = Math.max(30, Math.hypot(d[0] - a[0], d[1] - a[1]) * 0.38);
  const na = NORMAL[edge.fromSide];
  const nd = NORMAL[edge.toSide];
  return [a, [a[0] + na[0] * reach, a[1] + na[1] * reach], [d[0] + nd[0] * reach, d[1] + nd[1] * reach], d];
}

export function pointOn([a, b, c, d]: Point[], t: number): Point {
  const u = 1 - t;
  const at = (i: 0 | 1) => u ** 3 * a[i] + 3 * u * u * t * b[i] + 3 * u * t * t * c[i] + t ** 3 * d[i];
  return [at(0), at(1)];
}

export function cubicPath([a, b, c, d]: Point[]): string {
  const f = (p: Point) => `${round(p[0])} ${round(p[1])}`;
  return `M${f(a)} C${f(b)} ${f(c)} ${f(d)}`;
}

function round(n: number): number {
  return Math.round(n * 10) / 10;
}

export function labelPoint(edge: Edge, nodes: Map<string, BoardNode>): Point {
  if (edge.labelAt) return edge.labelAt;
  const [x, y] = pointOn(cubicOf(edge, nodes), 0.5);
  return [x, y - 22];
}

export function badgePoint(edge: Edge, nodes: Map<string, BoardNode>): Point {
  return pointOn(cubicOf(edge, nodes), 0.5);
}

export function textWidth(text: string, size: number): number {
  let em = 0;
  for (const c of text) em += ADVANCE.get(c) ?? CHAR_WIDTH;
  return em * size;
}

export function labelRect(edge: Edge, nodes: Map<string, BoardNode>): Rect | null {
  if (!edge.label) return null;
  const [x, y] = labelPoint(edge, nodes);
  const w = textWidth(edge.label, LABEL_SIZE);
  return { x: x - w / 2, y: y - LABEL_SIZE * 0.85, w, h: LABEL_SIZE * 1.1 };
}

export function frameLabelRect(frame: Frame): Rect {
  const w = textWidth(frame.title, FRAME_SIZE);
  const h = FRAME_SIZE * 1.2;
  const x = frame.corner.endsWith("left") ? frame.x + 18 : frame.x + frame.w - 18 - w;
  const y = frame.corner.startsWith("top") ? frame.y + 10 : frame.y + frame.h - 10 - h;
  return { x, y, w, h };
}

export function overlaps(a: Rect, b: Rect, gap = 0): boolean {
  return a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;
}

function inside(p: Point, r: Rect, pad = 0): boolean {
  return p[0] > r.x - pad && p[0] < r.x + r.w + pad && p[1] > r.y - pad && p[1] < r.y + r.h + pad;
}

function contains(outer: Rect, inner: Rect): boolean {
  return inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;
}

export function bounds(rects: Rect[]): Rect {
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  return { x, y, w: Math.max(...rects.map((r) => r.x + r.w)) - x, h: Math.max(...rects.map((r) => r.y + r.h)) - y };
}

export function notesOf(board: Board): Rect[] {
  return board.numbers ? [board.note, board.numbers.at] : [board.note];
}

export function boardBounds(board: Board): Rect {
  return bounds([...board.nodes, ...board.frames, ...notesOf(board)]);
}

export function titleWidth(node: BoardNode): number {
  return Math.max(textWidth(node.title, TITLE_SIZE), node.sub ? textWidth(node.sub, SUB_SIZE) : 0);
}

export function visibleAt(board: Board, step: number): Set<string> {
  if (step < 0) return new Set([...board.nodes.map((n) => n.id), ...board.frames.map((f) => f.id), ...board.edges.map((e) => e.id)]);
  const shown = new Set(board.steps.slice(0, step + 1).flatMap((s) => s.adds));
  for (const edge of board.edges) if (shown.has(edge.from) && shown.has(edge.to)) shown.add(edge.id);
  return shown;
}

export function addedAt(board: Board, step: number): Set<string> {
  if (step < 0) return new Set();
  const before = step === 0 ? new Set<string>() : visibleAt(board, step - 1);
  return new Set([...visibleAt(board, step)].filter((id) => !before.has(id)));
}

export function layoutProblems(board: Board): string[] {
  const problems: string[] = [];
  const nodes = new Map(board.nodes.map((n) => [n.id, n]));
  const ids = new Set<string>();
  for (const id of [...board.nodes.map((n) => n.id), ...board.frames.map((f) => f.id), ...board.edges.map((e) => e.id)]) {
    if (ids.has(id)) problems.push(`${id} is used twice`);
    ids.add(id);
  }

  for (const [i, a] of board.nodes.entries()) {
    for (const b of board.nodes.slice(i + 1)) if (overlaps(a, b, 16)) problems.push(`${a.id} sits on ${b.id}`);
    if (a.shape !== "bar" && a.shape !== "person" && titleWidth(a) > a.w - 16) problems.push(`${a.id} text is wider than its box`);
    for (const f of board.frames) {
      if (overlaps(a, f) && !contains(f, a)) problems.push(`${a.id} crosses the edge of ${f.id}`);
      if (overlaps(a, frameLabelRect(f), 6)) problems.push(`${a.id} covers the title of ${f.id}`);
    }
  }

  const stickies = [{ id: "note", rect: board.note }, ...(board.numbers ? [{ id: "numbers", rect: board.numbers.at }] : [])];
  for (const s of stickies) {
    for (const n of board.nodes) if (overlaps(n, s.rect, 16)) problems.push(`the ${s.id} note sits on ${n.id}`);
    for (const f of board.frames) if (overlaps(f, s.rect, 8)) problems.push(`the ${s.id} note sits on ${f.id}`);
  }
  if (board.numbers) {
    const { at, title, lines } = board.numbers;
    if (overlaps(board.note, at, 16)) problems.push("the two notes touch");
    if (textWidth(title, NOTE_TITLE_SIZE) > at.w - 40) problems.push("the numbers title is wider than its note");
    for (const line of lines) if (textWidth(line, NOTE_TEXT_SIZE) > at.w - 40) problems.push(`the numbers line "${line}" is too wide`);
    if (NUMBERS_TOP + lines.length * NUMBERS_LINE > at.h - 14) problems.push("the numbers note is too short for its lines");
  }

  const labels: { id: string; rect: Rect }[] = [...stickies];
  for (const edge of board.edges) {
    if (!nodes.has(edge.from) || !nodes.has(edge.to)) {
      problems.push(`${edge.id} joins a missing node`);
      continue;
    }
    const curve = cubicOf(edge, nodes);
    for (let k = 3; k <= 37; k++) {
      const p = pointOn(curve, k / 40);
      for (const n of board.nodes) {
        if (n.id === edge.from || n.id === edge.to) continue;
        if (inside(p, n, 6)) {
          problems.push(`${edge.id} runs through ${n.id}`);
          break;
        }
      }
      for (const f of board.frames) if (inside(p, frameLabelRect(f), 4)) problems.push(`${edge.id} runs through the title of ${f.id}`);
    }
    const rect = labelRect(edge, nodes);
    if (rect) labels.push({ id: edge.id, rect });
    const [bx, by] = badgePoint(edge, nodes);
    labels.push({ id: `${edge.id} badge`, rect: { x: bx - BADGE_RADIUS, y: by - BADGE_RADIUS, w: BADGE_RADIUS * 2, h: BADGE_RADIUS * 2 } });
  }

  if (textWidth("Three ideas behind it", NOTE_TITLE_SIZE) > board.note.w - 40) problems.push("the note title is wider than the note");
  for (const idea of board.ideas) for (const line of idea.split("|")) if (textWidth(line, NOTE_TEXT_SIZE) > board.note.w - 40) problems.push(`the note line "${line}" is too wide`);

  for (const [i, a] of labels.entries()) {
    for (const f of board.frames) if (a.id !== "note" && a.id !== "numbers" && !a.id.endsWith("badge") && overlaps(a.rect, f) && !contains(f, a.rect)) problems.push(`${a.id} sits on the line of ${f.id}`);
    for (const n of board.nodes) if (overlaps(a.rect, n, 2)) problems.push(`${a.id} covers ${n.id}`);
    for (const f of board.frames) if (overlaps(a.rect, frameLabelRect(f), 2)) problems.push(`${a.id} covers the title of ${f.id}`);
    for (const b of labels.slice(i + 1)) {
      const sameEdge = a.id.split(" ")[0] === b.id.split(" ")[0];
      if (!sameEdge && overlaps(a.rect, b.rect, 2)) problems.push(`${a.id} covers ${b.id}`);
    }
  }

  const unique = [...new Set(problems.map((p) => p.replace(/ \(\d+\)$/, "")))];
  return unique;
}

export function fitScale(area: Rect, width: number, height: number, pad = 32, max = 1): number {
  return Math.min(max, (width - pad * 2) / area.w, (height - pad * 2) / area.h);
}
