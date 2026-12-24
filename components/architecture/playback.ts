import { joinAreas, type Area } from "./geometry";
import type { Board, Hop, RoutedEdge, Story, StoryStep } from "./types";

/**
 * Pure story playback: where a step's packets are at a given time, which
 * parts it lights, how long a step stays up while playing, moving between
 * steps and stories, and deep links (#story-step).
 */

export const SPEEDS = [0.5, 1, 1.5, 2] as const;
export type Speed = (typeof SPEEDS)[number];

/** Board units per second for a packet at 1x. */
const PACKET_SPEED = 360;
const SHORTEST_HOP_MS = 700;
const LONGEST_HOP_MS = 1_600;
/** Pause at the end of a loop before the packets start again. */
const REST_MS = 1_100;

export type TimedHop = Hop & { start: number; end: number };

/** Start and end time (ms) of each hop. `together` hops leave with the one before. */
export function timeHops(hops: Hop[], lengthOf: (edge: string) => number, speed: number = 1) {
  const timed: TimedHop[] = [];
  let groupStart = 0;
  let groupEnd = 0;
  for (const hop of hops) {
    if (!hop.together) groupStart = groupEnd;
    const travel = Math.min(LONGEST_HOP_MS, Math.max(SHORTEST_HOP_MS, (lengthOf(hop.edge) / PACKET_SPEED) * 1000)) / speed;
    const end = groupStart + travel;
    groupEnd = Math.max(groupEnd, end);
    timed.push({ ...hop, start: groupStart, end });
  }
  return { timed, total: groupEnd + REST_MS / speed };
}

/**
 * Progress (0..1) of a hop at `time`, or null while it is not on screen.
 * Progress moves in whole steps so packets hop like sprites (brand motion).
 */
export function hopProgress(hop: TimedHop, time: number, steps = 18): number | null {
  if (time < hop.start || time > hop.end) return null;
  const t = (time - hop.start) / Math.max(1, hop.end - hop.start);
  return Math.min(1, Math.round(t * steps) / steps);
}

/** Packet numbers: hops that leave together share a number. */
export function numberHops(hops: Hop[]): number[] {
  let n = 0;
  return hops.map(({ together }) => (together ? Math.max(1, n) : ++n));
}

const READING_START_MS = 2_600;
const READING_MS_PER_LETTER = 38;

/** How long a step stays up while playing, at a given speed. */
export function readingTime(step: Pick<StoryStep, "title" | "text" | "moves" | "why">, speed: number = 1): number {
  const letters = [step.title, step.text, ...(step.moves ?? []), step.why ?? ""].join("").length;
  return Math.round((READING_START_MS + letters * READING_MS_PER_LETTER) / speed);
}

/** Nodes and edges a step lights. No hops and no `active` lights everything. */
export function findActive(edges: Pick<RoutedEdge, "id" | "from" | "to">[], step: Pick<StoryStep, "hops" | "active">) {
  const lit = new Set((step.hops ?? []).map(({ edge }) => edge));
  const nodes = new Set(step.active ?? []);
  for (const { id, from, to } of edges) {
    if (!lit.has(id)) continue;
    nodes.add(from[0]);
    nodes.add(to[0]);
  }
  const everything = nodes.size === 0;
  return { edges: lit, nodes, isLit: (id: string) => everything || nodes.has(id) };
}

/** The part of the board the camera should frame for a step. */
export function focusArea(board: Pick<Board, "width" | "height" | "nodes" | "zones">, edges: RoutedEdge[], step: StoryStep): Area {
  const whole = { x: 0, y: 0, w: board.width, h: board.height };
  if (step.focus === "all") return whole;
  const ids = step.focus ?? [...findActive(edges, step).nodes];
  const boxes: Area[] = [...board.nodes, ...(board.zones ?? [])].filter(({ id }) => ids.includes(id));
  const area = joinAreas(boxes);
  if (!area) return whole;
  // Room for packet tags above the top row and edge labels around.
  return { x: area.x - 30, y: area.y - 50, w: area.w + 60, h: area.h + 80 };
}

/** Resting spots (0..1) for packets when they don't travel: spread out when several share an edge. */
export function restingProgress(hops: Hop[]): number[] {
  return hops.map((hop, i) => {
    if (hop.restAt !== undefined) return hop.restAt;
    const same = hops.filter((h) => h.edge === hop.edge);
    if (same.length === 1) return 0.5;
    const k = hops.slice(0, i).filter((h) => h.edge === hop.edge).length;
    return (k + 1) / (same.length + 1);
  });
}

/* --- Moving around --------------------------------------------------------- */

export type Place = { story: number; step: number };

/** One step forward or back, crossing into the next or previous story. */
export function move(stories: Pick<Story, "steps">[], { story, step }: Place, by: 1 | -1): Place {
  const next = step + by;
  if (next >= 0 && next < stories[story].steps.length) return { story, step: next };
  const other = story + by;
  if (other < 0 || other >= stories.length) return { story, step };
  return { story: other, step: by === 1 ? 0 : stories[other].steps.length - 1 };
}

export function isLastStep(stories: Pick<Story, "steps">[], { story, step }: Place): boolean {
  return story === stories.length - 1 && step === stories[story].steps.length - 1;
}

/** First story on a board. */
export function firstStoryOf(stories: Pick<Story, "board">[], board: string): number {
  return Math.max(0, stories.findIndex((s) => s.board === board));
}

export function toHash(stories: Pick<Story, "id">[], { story, step }: Place): string {
  return `#${stories[story].id}-${step + 1}`;
}

export function fromHash(stories: Pick<Story, "id" | "steps">[], hash: string): Place | null {
  const [, id, number] = /^#([a-z][a-z0-9-]*?)(?:-(\d+))?$/.exec(hash) ?? [];
  if (!id) return null;
  const story = stories.findIndex((s) => s.id === id);
  if (story < 0) return null;
  const step = Number(number ?? 1) - 1;
  return { story, step: stories[story].steps[step] ? step : 0 };
}

/** The hops that travel together with hop `index` (the packet group on screen). */
export function tripGroup(hops: Hop[], index: number): number[] {
  if (index < 0 || index >= hops.length) return [];
  let first = index;
  while (first > 0 && hops[first].together) first--;
  let last = index;
  while (last + 1 < hops.length && hops[last + 1].together) last++;
  return Array.from({ length: last - first + 1 }, (_, i) => first + i);
}

/** Area around the two ends of the hops travelling with hop `index`. */
export function tripArea(board: Pick<Board, "nodes" | "zones">, edges: Pick<RoutedEdge, "id" | "from" | "to">[], hops: Hop[], index: number): Area | null {
  const ids = new Set<string>();
  for (const i of tripGroup(hops, index)) {
    const edge = edges.find((e) => e.id === hops[i].edge);
    if (edge) {
      ids.add(edge.from[0]);
      ids.add(edge.to[0]);
    }
  }
  const boxes: Area[] = [...board.nodes, ...(board.zones ?? [])].filter(({ id }) => ids.has(id));
  const area = joinAreas(boxes);
  return area && { x: area.x - 20, y: area.y - 50, w: area.w + 40, h: area.h + 70 };
}
