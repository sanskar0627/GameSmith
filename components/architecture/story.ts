import { addedAt, BAR_LABEL_REACH, bounds, fitScale, visibleAt, type Board, type BoardNode, type Rect } from "./board";

export type Place = { board: string; step: number };

export const START: Place = { board: "system", step: 0 };
export const PHONE_WIDTH = 640;
export const COMPACT_WIDTH = 900;
export const COMPACT_HEIGHT = 560;
const READABLE_SCALE = 0.62;

export function parseHash(hash: string, boards: Board[]): Place {
  const match = /^#?([a-z]+)-(map|\d+)$/.exec(hash.trim());
  if (!match) return START;
  const board = boards.find((b) => b.id === match[1]);
  if (!board) return START;
  if (match[2] === "map") return { board: board.id, step: -1 };
  const step = Number(match[2]) - 1;
  return { board: board.id, step: step >= 0 && step < board.steps.length ? step : 0 };
}

export function toHash({ board, step }: Place): string {
  return `#${board}-${step < 0 ? "map" : step + 1}`;
}

export function clampStep(board: Board, step: number): number {
  return Math.max(-1, Math.min(board.steps.length - 1, step));
}

export function readingTime(board: Board, step: number): number {
  const s = board.steps[step];
  if (!s) return 6000;
  const words = [...s.text, s.why, s.whyNot.a].join(" ").length;
  return Math.max(6000, Math.min(16000, words * 22));
}

export function focusIds(board: Board, step: number): Set<string> {
  if (step < 0) return new Set(board.nodes.map((n) => n.id));
  const s = board.steps[step];
  const ids = new Set(s.adds);
  for (const id of s.path) {
    const edge = board.edges.find((e) => e.id === id);
    if (edge) {
      ids.add(edge.from);
      ids.add(edge.to);
    }
  }
  return ids;
}

function rectsOf(board: Board, ids: Set<string>): Rect[] {
  return [...board.nodes, ...board.frames].filter((r) => ids.has(r.id));
}

function focusBox(parts: BoardNode[]): Rect {
  const solid = parts.filter((n) => n.shape !== "bar");
  if (solid.length === 0) return bounds(parts);
  const core = bounds(solid);
  const bars = parts
    .filter((n) => n.shape === "bar")
    .map((n) => {
      const top = Math.min(core.y, n.y);
      const bottom = Math.max(core.y + core.h, n.y + BAR_LABEL_REACH);
      return { x: n.x, y: top, w: n.w, h: bottom - top };
    });
  return bounds([core, ...bars]);
}

export function frameView(area: Rect, width: number, height: number): { k: number; x: number; y: number } {
  const pad = width < PHONE_WIDTH ? 20 : 40;
  const top = width < PHONE_WIDTH ? 56 : 64;
  const k = fitScale(area, width, height - top + pad, pad, width < PHONE_WIDTH ? 0.85 : 1);
  return { k, x: width / 2 - (area.x + area.w / 2) * k, y: top + (height - top) / 2 - (area.y + area.h / 2) * k };
}

export function isCompact(width: number, height: number): boolean {
  return width > 0 && (width < COMPACT_WIDTH || height < COMPACT_HEIGHT);
}

export function cameraTarget(board: Board, step: number, width = 0, height = 0): Rect {
  if (step < 0) return bounds([...board.nodes, ...board.frames, board.note]);
  if (!isCompact(width, height)) return bounds(rectsOf(board, visibleAt(board, step)));
  const s = board.steps[step];
  const near = focusIds(board, step);
  const pick = (ids: Iterable<string>) => {
    const wanted = new Set(ids);
    return board.nodes.filter((n) => wanted.has(n.id));
  };
  const candidates = [
    pick(near),
    pick(s.adds),
    ...s.path.map((id) => {
      const edge = board.edges.find((e) => e.id === id);
      return edge ? pick([edge.from, edge.to]) : [];
    }),
    ...s.adds.map((id) => pick([id])),
  ].filter((parts) => parts.length > 0);
  const room = height - 56;
  for (const parts of candidates) {
    const box = focusBox(parts);
    if (fitScale(box, width, room, 20) >= READABLE_SCALE) return box;
  }
  return focusBox(candidates.at(-1) ?? board.nodes);
}

export { addedAt, visibleAt };
