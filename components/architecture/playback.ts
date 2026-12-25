import type { View } from "./types";

export type Place = { view: number; step: number };

export function stepCount(view: View): number {
  return view.steps.length;
}

export function move(views: View[], place: Place, by: 1 | -1): Place {
  const count = stepCount(views[place.view]);
  const next = place.step + by;
  if (next < 0 || next >= count) return place;
  return { view: place.view, step: next };
}

export function toHash(views: View[], place: Place): string {
  return `#${views[place.view].id}-${place.step + 1}`;
}

export function fromHash(views: View[], hash: string): Place | null {
  const match = /^#([a-z][a-z0-9-]*?)(?:-(\d+))?$/.exec(hash);
  if (!match) return null;
  const view = views.findIndex((v) => v.id === match[1]);
  if (view < 0) return null;
  const wanted = match[2] ? Number(match[2]) - 1 : 0;
  const step = wanted >= 0 && wanted < stepCount(views[view]) ? wanted : 0;
  return { view, step };
}

export type Timed = { start: number; end: number };

export function hopDuration(length: number): number {
  return Math.round(Math.min(1300, Math.max(650, 420 + length * 1.4)));
}

export function timeHops(lengths: number[], gap = 120): { timed: Timed[]; total: number } {
  let clock = 0;
  const timed = lengths.map((length) => {
    const start = clock;
    const end = start + hopDuration(length);
    clock = end + gap;
    return { start, end };
  });
  return { timed, total: Math.max(0, clock - gap) };
}

export function steppedProgress(timed: Timed, now: number, frames = 16): number | null {
  if (now < timed.start || now > timed.end) return null;
  const raw = (now - timed.start) / (timed.end - timed.start || 1);
  return Math.round(raw * frames) / frames;
}

export function readingTime(text: string, animation: number): number {
  const words = text.split(/\s+/).filter(Boolean).length;
  return Math.max(4200, animation + 1600, words * 260);
}
