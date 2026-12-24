import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const load = (path: string): Promise<any> => import(/* @vite-ignore */ resolve(path));
const kart = (name: string) => load(`sandbox/template/files/templates/kart/src/game/${name}.ts`);
const platformer = (name: string) => load(`sandbox/template/files/templates/platformer/src/game/${name}.ts`);

type V3 = [number, number, number];
type Box = { min: V3; max: V3 };
type PlatformData = { at: V3; size: [number, number]; depth?: number; kind?: string };
type LevelData = { id: string; platforms: PlatformData[]; movers: { from: V3; to: V3; size: [number, number] }[]; coins: V3[]; stars: V3[]; checkpoints: V3[]; springs: V3[]; hazards: V3[]; goal: V3; start: V3 };

describe("kart track layout", () => {
  it("the default circuit is a clean closed loop with room between its parts", async () => {
    const { buildLayout, minSelfDistance } = await kart("layout");
    const { CONFIG } = await kart("config");
    const t = CONFIG.track;
    const layout = buildLayout(t.points, t.samples, t.width, CONFIG.ai.apex, CONFIG.ai.lineSmoothing);
    expect(layout.length).toBeGreaterThan(500);
    expect(layout.length).toBeLessThan(1500);
    const corridor = (t.width / 2 + t.curb + t.shoulder) * 2;
    expect(minSelfDistance(layout, 60)).toBeGreaterThan(corridor + 6);
    let tightest = 0;
    for (const c of layout.curvature) tightest = Math.max(tightest, Math.abs(c));
    expect(1 / tightest).toBeGreaterThan(t.width);
  });

  it("the racing line cuts to the inside of a corner and stays on the road", async () => {
    const { buildLayout, pointAt } = await kart("layout");
    const circle = Array.from({ length: 16 }, (_, i) => [Math.cos((i / 16) * Math.PI * 2) * 50, Math.sin((i / 16) * Math.PI * 2) * 50]);
    const layout = buildLayout(circle, 400, 14, 0.4, 0.2);
    for (const i of [0, 100, 250]) {
      const [x, z] = pointAt(layout, layout.s[i], layout.line[i]);
      expect(Math.hypot(x, z)).toBeLessThan(50);
      expect(Math.abs(layout.line[i])).toBeLessThanOrEqual(7);
    }
  });

  it("projects points onto the track with signed lateral offsets", async () => {
    const { buildLayout, project, pointAt } = await kart("layout");
    const { CONFIG } = await kart("config");
    const layout = buildLayout(CONFIG.track.points, CONFIG.track.samples, CONFIG.track.width);
    const s = layout.length * 0.3;
    for (const lateral of [-5, 0, 5]) {
      const [x, z] = pointAt(layout, s, lateral);
      const hit = project(layout, x, z);
      expect(hit.lateral).toBeCloseTo(lateral, 0);
      expect(Math.abs(hit.s - s)).toBeLessThan(2);
      const hinted = project(layout, x, z, hit.index);
      expect(hinted.index).toBe(hit.index);
    }
  });

  it("ranks racers by finish time, then by distance", async () => {
    const { rankStandings } = await kart("layout");
    const order = rankStandings(
      [
        { id: "a", laps: 1, s: 10, finishedAt: null },
        { id: "b", laps: 2, s: 5, finishedAt: null },
        { id: "c", laps: 3, s: 1, finishedAt: 95 },
        { id: "d", laps: 3, s: 2, finishedAt: 90 },
        { id: "e", laps: 1, s: 400, finishedAt: null },
      ],
      500,
    ).map((r: { id: string }) => r.id);
    expect(order).toEqual(["d", "c", "b", "e", "a"]);
  });

  it("rubber-bands rivals within limits and formats the HUD", async () => {
    const { rubberBand, ordinal, formatTime } = await kart("layout");
    const band = { ahead: 0.0035, behind: 0.006, maxSlow: 0.16, maxFast: 0.14 };
    expect(rubberBand(0, band)).toBe(1);
    expect(rubberBand(20, band)).toBeLessThan(1);
    expect(rubberBand(10_000, band)).toBeCloseTo(0.84);
    expect(rubberBand(-10_000, band)).toBeCloseTo(1.14);
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22].map(ordinal)).toEqual(["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd"]);
    expect(formatTime(65.432)).toBe("1:05.43");
    expect(formatTime(9.5)).toBe("0:09.50");
  });

  it("boost pads sit on the road", async () => {
    const { CONFIG } = await kart("config");
    for (const pad of CONFIG.track.boostPads) {
      expect(pad.at).toBeGreaterThanOrEqual(0);
      expect(pad.at).toBeLessThan(1);
      expect(Math.abs(pad.offset) * (CONFIG.track.width / 2) + 2.1).toBeLessThanOrEqual(CONFIG.track.width / 2);
    }
  });
});

describe("platformer levels", async () => {
  const { LEVELS } = await platformer("levels");
  const levels = LEVELS as LevelData[];
  const { CONFIG } = await platformer("config");
  const jump = CONFIG.player.jumpSpeed ** 2 / (2 * -CONFIG.player.gravity);
  const springHeight = CONFIG.player.springSpeed ** 2 / (2 * -CONFIG.player.gravity);
  const depthOf = (p: { at: V3; depth?: number; kind?: string }) => p.depth ?? (p.kind === "float" ? CONFIG.world.platformDepth : p.kind === "stone" ? 1.4 : p.at[1] + 6.5);
  const boxOf = (p: { at: V3; size: [number, number]; depth?: number; kind?: string }): Box => ({
    min: [p.at[0] - p.size[0] / 2, p.at[1] - depthOf(p), p.at[2] - p.size[1] / 2],
    max: [p.at[0] + p.size[0] / 2, p.at[1], p.at[2] + p.size[1] / 2],
  });
  const overlaps = (a: Box, b: Box, margin = 0) => [0, 1, 2].every((i) => a.min[i]! < b.max[i]! - margin && b.min[i]! < a.max[i]! - margin);
  const gap = (a: Box, b: Box) => Math.hypot(Math.max(0, a.min[0] - b.max[0], b.min[0] - a.max[0]), Math.max(0, a.min[2] - b.max[2], b.min[2] - a.max[2]));

  it("has three levels with three stars each", () => {
    expect(LEVELS).toHaveLength(3);
    for (const level of LEVELS) expect(level.stars).toHaveLength(3);
    expect(new Set(LEVELS.map((l: { id: string }) => l.id)).size).toBe(3);
  });

  for (const level of levels) it(`${level.id}: moving platforms never pass through solid platforms`, () => {
    for (const m of level.movers) {
      const half = [m.size[0] / 2, 0.25, m.size[1] / 2];
      const swept: Box = {
        min: [Math.min(m.from[0], m.to[0]) - half[0], Math.min(m.from[1], m.to[1]) - 0.5, Math.min(m.from[2], m.to[2]) - half[2]],
        max: [Math.max(m.from[0], m.to[0]) + half[0], Math.max(m.from[1], m.to[1]), Math.max(m.from[2], m.to[2]) + half[2]],
      };
      for (const p of level.platforms) expect(overlaps(swept, boxOf(p), 0.05), `${level.id} mover ${JSON.stringify(m.from)} hits ${JSON.stringify(p.at)}`).toBe(false);
    }
  });

  for (const level of levels) it(`${level.id}: every pickup, spring, spike and the goal stands on something`, () => {
    const surfaces: Box[] = [
      ...level.platforms.map(boxOf),
      ...level.movers.map((m: { from: V3; to: V3; size: [number, number] }) => ({
        min: [Math.min(m.from[0], m.to[0]) - m.size[0] / 2, Math.min(m.from[1], m.to[1]) - 0.5, Math.min(m.from[2], m.to[2]) - m.size[1] / 2] as V3,
        max: [Math.max(m.from[0], m.to[0]) + m.size[0] / 2, Math.max(m.from[1], m.to[1]), Math.max(m.from[2], m.to[2]) + m.size[1] / 2] as V3,
      })),
    ];
    const supported = (p: V3, maxAbove: number, slack = 0.6) =>
      surfaces.some((s) => p[0] >= s.min[0] - slack && p[0] <= s.max[0] + slack && p[2] >= s.min[2] - slack && p[2] <= s.max[2] + slack && p[1] >= s.max[1] - 0.6 && p[1] - s.max[1] <= maxAbove);
    const between = (p: V3) => level.platforms.some((a: { at: V3; size: [number, number] }) => level.platforms.some((b: { at: V3; size: [number, number] }) => a !== b && Math.hypot(a.at[0] - b.at[0], a.at[2] - b.at[2]) < 13 && Math.hypot((a.at[0] + b.at[0]) / 2 - p[0], (a.at[2] + b.at[2]) / 2 - p[2]) < 4.5));
    for (const c of level.coins) expect(supported(c, jump + 0.9) || between(c), `${level.id} coin ${c}`).toBe(true);
    for (const s of level.stars) expect(supported(s, jump + 1.6), `${level.id} star ${s}`).toBe(true);
    for (const p of [...level.checkpoints, ...level.springs, ...level.hazards, level.goal, level.start]) expect(supported(p, 0.2, 0), `${level.id} ${p}`).toBe(true);
  });

  for (const level of levels) it(`${level.id}: every platform can be reached by a jump, a mover or a spring`, () => {
    const boxes = level.platforms.map(boxOf);
    const movers: Box[] = level.movers.flatMap((m: { from: V3; to: V3; size: [number, number] }) =>
      [m.from, m.to].map((p) => ({ min: [p[0] - m.size[0] / 2, p[1] - 0.5, p[2] - m.size[1] / 2] as V3, max: [p[0] + m.size[0] / 2, p[1], p[2] + m.size[1] / 2] as V3 })),
    );
    const sources = [...boxes, ...movers];
    boxes.forEach((target: Box, i: number) => {
      if (i === 0) return;
      const byJump = sources.some((s) => s !== target && gap(s, target) <= 4.2 && target.max[1] - s.max[1] <= jump - 0.2);
      const bySpring = level.springs.some((sp: V3) => Math.hypot(Math.max(0, target.min[0] - sp[0], sp[0] - target.max[0]), Math.max(0, target.min[2] - sp[2], sp[2] - target.max[2])) <= 7 && target.max[1] - sp[1] <= springHeight - 0.3);
      expect(byJump || bySpring, `${level.id} platform ${i} at ${JSON.stringify(level.platforms[i].at)}`).toBe(true);
    });
  });
});
