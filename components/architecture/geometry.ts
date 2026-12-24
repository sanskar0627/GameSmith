import type { Anchor, Board, BoardEdge, BoardNode, Point, RoutedEdge, Side } from "./types";

/**
 * Pure geometry for the architecture boards: anchors on box sides,
 * right-angle routes with rounded corners, points along a route, and the
 * camera that frames part of a board. No DOM, so it is unit tested and the
 * packets can be placed without measuring SVG paths.
 */

export const DIRECTIONS: Record<Side, Point> = {
  top: { x: 0, y: -1 },
  right: { x: 1, y: 0 },
  bottom: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
};

/** Lines stop this far from a box so the arrowhead is visible. */
export const GAP = 6;
const DEFAULT_PULL = 22;
const CORNER = 10;
const HEAD = 9;

const round = (value: number) => Math.round(value * 10) / 10;

type Box = { x: number; y: number; w: number; h: number };

export function findBox(board: Pick<Board, "id" | "nodes" | "zones">, id: string): Box {
  const box = board.nodes.find((node) => node.id === id) ?? board.zones?.find((zone) => zone.id === id);
  if (!box) throw new Error(`The board "${board.id}" has no "${id}"`);
  return box;
}

export function anchorPoint(box: Box, [, side, position = 0.5]: Anchor): Point {
  const { x: dx, y: dy } = DIRECTIONS[side];
  return {
    x: box.x + (dx === 0 ? box.w * position : dx > 0 ? box.w : 0) + dx * GAP,
    y: box.y + (dy === 0 ? box.h * position : dy > 0 ? box.h : 0) + dy * GAP,
  };
}

const isHorizontal = (side: Side) => side === "left" || side === "right";

/** Joins two points with right angles, horizontal leg first unless told otherwise. */
function elbow(a: Point, b: Point, horizontalFirst: boolean): Point[] {
  if (a.x === b.x || a.y === b.y) return [];
  return [horizontalFirst ? { x: b.x, y: a.y } : { x: a.x, y: b.y }];
}

/** Drops repeated points and points in the middle of a straight run. */
export function simplify(points: Point[]): Point[] {
  const unique = points.filter((p, i) => i === 0 || p.x !== points[i - 1].x || p.y !== points[i - 1].y);
  return unique.filter((p, i) => {
    if (i === 0 || i === unique.length - 1) return true;
    const a = unique[i - 1];
    const c = unique[i + 1];
    return !((a.x === p.x && p.x === c.x) || (a.y === p.y && p.y === c.y));
  });
}

/** Corner points of a right-angle route from one anchor to another. */
export function routePoints(start: Point, startSide: Side, end: Point, endSide: Side, pull = DEFAULT_PULL, via: Point[] = []): Point[] {
  const out = DIRECTIONS[startSide];
  const back = DIRECTIONS[endSide];
  const first = { x: start.x + out.x * pull, y: start.y + out.y * pull };
  const last = { x: end.x + back.x * pull, y: end.y + back.y * pull };
  const points: Point[] = [start, first];

  if (via.length > 0) {
    // Keep going the way the line already runs, then turn.
    let previous = first;
    let horizontal = isHorizontal(startSide);
    for (const corner of [...via, last]) {
      const turn = elbow(previous, corner, horizontal);
      points.push(...turn, corner);
      if (turn.length > 0) horizontal = !horizontal;
      else if (previous.y === corner.y && previous.x !== corner.x) horizontal = true;
      else if (previous.x === corner.x && previous.y !== corner.y) horizontal = false;
      previous = corner;
    }
  } else if (isHorizontal(startSide) && isHorizontal(endSide)) {
    const middle = (first.x + last.x) / 2;
    points.push({ x: middle, y: first.y }, { x: middle, y: last.y }, last);
  } else if (!isHorizontal(startSide) && !isHorizontal(endSide)) {
    const middle = (first.y + last.y) / 2;
    points.push({ x: first.x, y: middle }, { x: last.x, y: middle }, last);
  } else {
    points.push(...elbow(first, last, isHorizontal(startSide)), last);
  }
  points.push(end);
  return simplify(points.map((p) => ({ x: round(p.x), y: round(p.y) })));
}

/** SVG path through the points with rounded corners. */
export function roundedPath(points: Point[], radius = CORNER): string {
  if (points.length === 0) return "";
  let d = `M${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i];
    const a = points[i - 1];
    const c = points[i + 1];
    const r = Math.min(radius, Math.hypot(p.x - a.x, p.y - a.y) / 2, Math.hypot(c.x - p.x, c.y - p.y) / 2);
    const into = towards(p, a, r);
    const outOf = towards(p, c, r);
    d += `L${round(into.x)} ${round(into.y)}Q${p.x} ${p.y} ${round(outOf.x)} ${round(outOf.y)}`;
  }
  const end = points[points.length - 1];
  return `${d}L${end.x} ${end.y}`;
}

function towards(from: Point, to: Point, distance: number): Point {
  const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  return { x: from.x + ((to.x - from.x) / length) * distance, y: from.y + ((to.y - from.y) / length) * distance };
}

export function polylineLength(points: Point[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  return total;
}

/** The point `distance` along the polyline (clamped to its ends). */
export function pointAlong(points: Point[], distance: number): Point {
  if (points.length === 0) return { x: 0, y: 0 };
  let left = Math.max(0, distance);
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const piece = Math.hypot(b.x - a.x, b.y - a.y);
    if (left <= piece && piece > 0) {
      const t = left / piece;
      return { x: round(a.x + (b.x - a.x) * t), y: round(a.y + (b.y - a.y) * t) };
    }
    left -= piece;
  }
  return points[points.length - 1];
}

/** Arrowhead (two short strokes) at the end of the route. */
function arrowHead(points: Point[]): string {
  const end = points[points.length - 1];
  const before = points[points.length - 2] ?? end;
  const angle = Math.atan2(end.y - before.y, end.x - before.x);
  const wing = (turn: number) => `${round(end.x - HEAD * Math.cos(angle + turn))} ${round(end.y - HEAD * Math.sin(angle + turn))}`;
  return `M${wing(0.55)}L${end.x} ${end.y}L${wing(-0.55)}`;
}

export function routeEdge(board: Pick<Board, "id" | "nodes" | "zones">, edge: BoardEdge): RoutedEdge {
  const start = anchorPoint(findBox(board, edge.from[0]), edge.from);
  const end = anchorPoint(findBox(board, edge.to[0]), edge.to);
  const points = routePoints(start, edge.from[1], end, edge.to[1], edge.pull, edge.via);
  const length = polylineLength(points);
  return {
    ...edge,
    points,
    path: roundedPath(points),
    head: arrowHead(points),
    labelPoint: pointAlong(points, length * (edge.labelAt ?? 0.5)),
    length,
  };
}

export function routeBoard(board: Board): RoutedEdge[] {
  return board.edges.map((edge) => routeEdge(board, edge));
}

/* --- Camera ---------------------------------------------------------------- */

export type Area = { x: number; y: number; w: number; h: number };
export type Camera = { x: number; y: number; scale: number };

export function joinAreas(areas: Area[]): Area | null {
  if (areas.length === 0) return null;
  const x = Math.min(...areas.map((a) => a.x));
  const y = Math.min(...areas.map((a) => a.y));
  return {
    x,
    y,
    w: Math.max(...areas.map((a) => a.x + a.w)) - x,
    h: Math.max(...areas.map((a) => a.y + a.h)) - y,
  };
}

/** Centers `area` in the view at the largest scale that fits, up to `maxScale`. */
export function aimCamera(area: Area, view: { width: number; height: number }, maxScale: number, padding = 20): Camera {
  const scale = Math.max(
    0.01,
    Math.min((view.width - padding * 2) / Math.max(1, area.w), (view.height - padding * 2) / Math.max(1, area.h), maxScale),
  );
  return {
    x: round(view.width / 2 - (area.x + area.w / 2) * scale),
    y: round(view.height / 2 - (area.y + area.h / 2) * scale),
    scale,
  };
}

/**
 * Keeps the board covering the view: no empty margin past the board's edge
 * when the board is bigger than the view, centered when it is smaller.
 */
export function clampCamera(camera: Camera, board: { width: number; height: number }, view: { width: number; height: number }, margin = 16): Camera {
  const axis = (offset: number, size: number, room: number) => {
    const scaled = size * camera.scale;
    if (scaled + margin * 2 <= room) return round((room - scaled) / 2);
    return round(Math.min(margin, Math.max(room - scaled - margin, offset)));
  };
  return { scale: camera.scale, x: axis(camera.x, board.width, view.width), y: axis(camera.y, board.height, view.height) };
}

/** A packet's tag: by default a label box centred 40px above the packet (see packets.tsx). */
export const TAG_CHAR_WIDTH = 7.9;
export function tagBox(label: string, at: Point): Area {
  const w = Math.round(label.length * TAG_CHAR_WIDTH + 16);
  return { x: at.x - w / 2, y: at.y - 40, w, h: 22 };
}

/** What a resting tag must not cover: whole boxes, but only the header strip of a container (its inside holds other boxes). */
export function tagObstacles(nodes: Pick<BoardNode, "x" | "y" | "w" | "h" | "kind">[]): Area[] {
  return nodes.map((n) => (n.kind === "container" ? { x: n.x, y: n.y, w: n.w, h: Math.min(n.h, 44) } : n));
}

export function overlapArea(a: Area, b: Area): number {
  const dx = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const dy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return dx > 0 && dy > 0 ? dx * dy : 0;
}

/**
 * Where a resting packet's tag goes: above it unless that covers a box, then
 * below, right, left or a step further out, whichever covers the least.
 */
export function placeTag(label: string, at: Point, obstacles: Area[]): Area {
  const above = tagBox(label, at);
  const { w, h } = above;
  const candidates = [
    above,
    { x: above.x, y: at.y + 18, w, h },
    { x: at.x + 16, y: at.y - h / 2, w, h },
    { x: at.x - 16 - w, y: at.y - h / 2, w, h },
    // A little further out, for packets squeezed between two boxes.
    { x: above.x, y: at.y - 62, w, h },
    { x: above.x, y: at.y + 40, w, h },
  ];
  let best = above;
  let bestCost = Infinity;
  for (const box of candidates) {
    const cost = obstacles.reduce((sum, o) => sum + overlapArea(box, o), 0);
    if (cost < bestCost) [best, bestCost] = [box, cost];
    if (cost === 0) break;
  }
  return best;
}
