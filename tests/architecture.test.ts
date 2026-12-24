import { describe, expect, it } from "vitest";

import { DRAWN_BOARDS, STORIES } from "@/components/architecture/boards";
import { buildDataBoard, tableDepths, TABLE_NOTES, visibleColumns, type TableInfo } from "@/components/architecture/boards/data";
import {
  aimCamera,
  anchorPoint,
  clampCamera,
  joinAreas,
  pointAlong,
  polylineLength,
  roundedPath,
  routeBoard,
  routePoints,
  simplify,
  overlapArea,
  placeTag,
  tagObstacles,
} from "@/components/architecture/geometry";
import {
  findActive,
  focusArea,
  fromHash,
  hopProgress,
  isLastStep,
  move,
  numberHops,
  readingTime,
  restingProgress,
  timeHops,
  toHash,
  tripArea,
  tripGroup,
} from "@/components/architecture/playback";
import { readSchema } from "@/components/architecture/schema";
import type { Board, Story } from "@/components/architecture/types";

/* --- Geometry -------------------------------------------------------------- */

describe("architecture geometry", () => {
  const box = { x: 100, y: 100, w: 200, h: 100 };

  it("puts anchors just outside the box side", () => {
    expect(anchorPoint(box, ["a", "right"])).toEqual({ x: 306, y: 150 });
    expect(anchorPoint(box, ["a", "top", 0.25])).toEqual({ x: 150, y: 94 });
    expect(anchorPoint(box, ["a", "left", 1])).toEqual({ x: 94, y: 200 });
  });

  it("routes with right angles only", () => {
    const cases = [
      routePoints({ x: 0, y: 0 }, "right", { x: 200, y: 80 }, "left"),
      routePoints({ x: 0, y: 0 }, "bottom", { x: 120, y: 200 }, "top"),
      routePoints({ x: 0, y: 0 }, "right", { x: 200, y: 200 }, "top"),
      routePoints({ x: 0, y: 0 }, "top", { x: 300, y: -10 }, "top", 20, [{ x: 0, y: -60 }, { x: 300, y: -60 }]),
    ];
    for (const points of cases) {
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1];
        const b = points[i];
        expect(a.x === b.x || a.y === b.y, `segment ${JSON.stringify([a, b])}`).toBe(true);
      }
    }
    expect(cases[0][0]).toEqual({ x: 0, y: 0 });
    expect(cases[0].at(-1)).toEqual({ x: 200, y: 80 });
  });

  it("drops duplicate and collinear points", () => {
    expect(
      simplify([
        { x: 0, y: 0 },
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 20, y: 0 },
        { x: 20, y: 10 },
      ]),
    ).toEqual([
      { x: 0, y: 0 },
      { x: 20, y: 0 },
      { x: 20, y: 10 },
    ]);
  });

  it("walks along a polyline and clamps at the ends", () => {
    const points = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 50 },
    ];
    expect(polylineLength(points)).toBe(150);
    expect(pointAlong(points, 50)).toEqual({ x: 50, y: 0 });
    expect(pointAlong(points, 125)).toEqual({ x: 100, y: 25 });
    expect(pointAlong(points, -5)).toEqual({ x: 0, y: 0 });
    expect(pointAlong(points, 999)).toEqual({ x: 100, y: 50 });
  });

  it("rounds corners without overshooting short segments", () => {
    const d = roundedPath([
      { x: 0, y: 0 },
      { x: 8, y: 0 },
      { x: 8, y: 100 },
    ]);
    expect(d).toBe("M0 0L4 0Q8 0 8 4L8 100");
  });

  it("frames an area in the middle of the view", () => {
    const camera = aimCamera({ x: 0, y: 0, w: 200, h: 100 }, { width: 440, height: 240 }, 5, 20);
    expect(camera.scale).toBe(2);
    expect(camera).toMatchObject({ x: 20, y: 20 });
    expect(aimCamera({ x: 0, y: 0, w: 10, h: 10 }, { width: 400, height: 400 }, 1).scale).toBe(1);
    expect(joinAreas([])).toBeNull();
    // A big board never shows empty space past its edge; a small one is centered.
    const big = { width: 2000, height: 1000 };
    expect(clampCamera({ x: 300, y: -5000, scale: 1 }, big, { width: 800, height: 600 }, 10)).toEqual({ x: 10, y: -410, scale: 1 });
    expect(clampCamera({ x: 0, y: 0, scale: 0.2 }, big, { width: 800, height: 600 }, 10)).toEqual({ x: 200, y: 200, scale: 0.2 });
    expect(joinAreas([box, { x: 0, y: 300, w: 10, h: 10 }])).toEqual({ x: 0, y: 100, w: 300, h: 210 });
  });
});

/* --- Playback -------------------------------------------------------------- */

const stories: Story[] = [
  { id: "one", title: "One", board: "a", steps: [{ title: "1a", text: "" }, { title: "1b", text: "" }] },
  { id: "two", title: "Two", board: "b", steps: [{ title: "2a", text: "" }] },
];

describe("architecture playback", () => {
  it("steps through stories and stops at both ends", () => {
    expect(move(stories, { story: 0, step: 0 }, 1)).toEqual({ story: 0, step: 1 });
    expect(move(stories, { story: 0, step: 1 }, 1)).toEqual({ story: 1, step: 0 });
    expect(move(stories, { story: 1, step: 0 }, -1)).toEqual({ story: 0, step: 1 });
    expect(move(stories, { story: 0, step: 0 }, -1)).toEqual({ story: 0, step: 0 });
    expect(move(stories, { story: 1, step: 0 }, 1)).toEqual({ story: 1, step: 0 });
    expect(isLastStep(stories, { story: 1, step: 0 })).toBe(true);
    expect(isLastStep(stories, { story: 0, step: 1 })).toBe(false);
  });

  it("round-trips deep links and ignores bad ones", () => {
    expect(toHash(stories, { story: 0, step: 1 })).toBe("#one-2");
    expect(fromHash(stories, "#one-2")).toEqual({ story: 0, step: 1 });
    expect(fromHash(stories, "#two")).toEqual({ story: 1, step: 0 });
    expect(fromHash(stories, "#one-9")).toEqual({ story: 0, step: 0 });
    expect(fromHash(stories, "#nope-1")).toBeNull();
    expect(fromHash(stories, "")).toBeNull();
    for (const [index, story] of STORIES.entries()) {
      expect(fromHash(STORIES, toHash(STORIES, { story: index, step: story.steps.length - 1 }))).toEqual({
        story: index,
        step: story.steps.length - 1,
      });
    }
  });

  it("times hops: together hops leave at once, speed scales everything", () => {
    const hops = [{ edge: "a" }, { edge: "b", together: true }, { edge: "c" }];
    const length = (edge: string) => ({ a: 360, b: 3600, c: 36 })[edge] ?? 0;
    const { timed, total } = timeHops(hops, length);
    expect(timed[0]).toMatchObject({ start: 0, end: 1000 });
    expect(timed[1]).toMatchObject({ start: 0, end: 1600 }); // capped
    expect(timed[2]).toMatchObject({ start: 1600, end: 2300 }); // floor
    expect(total).toBe(2300 + 1100);
    const fast = timeHops(hops, length, 2);
    expect(fast.timed[2].end).toBe(1150);
    expect(fast.total).toBe(1150 + 550);
  });

  it("moves packets in whole steps and hides them off their hop", () => {
    const hop = { edge: "a", start: 100, end: 1100 };
    expect(hopProgress(hop, 50)).toBeNull();
    expect(hopProgress(hop, 1200)).toBeNull();
    expect(hopProgress(hop, 100)).toBe(0);
    expect(hopProgress(hop, 1100)).toBe(1);
    expect(hopProgress(hop, 600, 4)).toBe(0.5);
    expect(hopProgress(hop, 640, 4)).toBe(0.5);
  });

  it("numbers trips and spreads resting packets that share an edge", () => {
    expect(numberHops([{ edge: "a" }, { edge: "b", together: true }, { edge: "c" }])).toEqual([1, 1, 2]);
    expect(restingProgress([{ edge: "a" }, { edge: "b" }, { edge: "b", back: true }])).toEqual([0.5, 1 / 3, 2 / 3]);
    expect(tripGroup([{ edge: "a" }, { edge: "b", together: true }, { edge: "c" }], 1)).toEqual([0, 1]);
    expect(tripGroup([{ edge: "a" }], 3)).toEqual([]);
  });

  it("gives longer steps more reading time, shorter at higher speed", () => {
    const short = readingTime({ title: "Hi", text: "Short." });
    const long = readingTime({ title: "Hi", text: "A much longer narration with many more letters in it." });
    expect(long).toBeGreaterThan(short);
    expect(readingTime({ title: "Hi", text: "Short." }, 2)).toBe(Math.round(short / 2));
  });

  it("lights hop ends, and everything when nothing is named", () => {
    const edges = [{ id: "e", from: ["x", "right"], to: ["y", "left"] }] as Parameters<typeof findActive>[0];
    const lit = findActive(edges, { hops: [{ edge: "e" }], active: ["z"] });
    expect([...lit.nodes].sort()).toEqual(["x", "y", "z"]);
    expect(lit.isLit("w")).toBe(false);
    expect(findActive(edges, {}).isLit("w")).toBe(true);
  });
});

/* --- The real boards ------------------------------------------------------- */

const dataBoard = buildDataBoard(readSchema(), TABLE_NOTES);
const boards: Board[] = [...DRAWN_BOARDS, dataBoard];

describe("architecture boards", () => {
  it("have unique ids and resolvable edges", () => {
    expect(new Set(boards.map((b) => b.id)).size).toBe(boards.length);
    for (const board of boards) {
      const ids = [...board.nodes.map((n) => n.id), ...(board.zones ?? []).map((z) => z.id)];
      expect(new Set(ids).size, `${board.id} ids`).toBe(ids.length);
      expect(new Set(board.edges.map((e) => e.id)).size, `${board.id} edge ids`).toBe(board.edges.length);
      expect(() => routeBoard(board)).not.toThrow();
    }
  });

  it("keep every box inside the board", () => {
    for (const board of boards) {
      for (const box of [...board.nodes, ...(board.zones ?? [])]) {
        expect(box.x >= 0 && box.y >= 0 && box.x + box.w <= board.width && box.y + box.h <= board.height, `${board.id}/${box.id}`).toBe(true);
      }
    }
  });

  it("stories only use edges and nodes that exist on their board", () => {
    expect(new Set(STORIES.map((s) => s.id)).size).toBe(STORIES.length);
    for (const story of STORIES) {
      expect(story.id, "ids must work in #id-step links").toMatch(/^[a-z][a-z0-9-]*[a-z]$/);
      const board = boards.find((b) => b.id === story.board);
      expect(board, story.id).toBeDefined();
      const edges = new Set(board!.edges.map((e) => e.id));
      const ids = new Set([...board!.nodes.map((n) => n.id), ...(board!.zones ?? []).map((z) => z.id)]);
      for (const step of story.steps) {
        for (const hop of step.hops ?? []) expect(edges.has(hop.edge), `${story.id}: "${step.title}" uses ${hop.edge}`).toBe(true);
        for (const id of [...(step.active ?? []), ...(Array.isArray(step.focus) ? step.focus : [])]) {
          expect(ids.has(id), `${story.id}: "${step.title}" names ${id}`).toBe(true);
        }
        expect(step.text.length, `${story.id}: "${step.title}"`).toBeGreaterThan(0);
        expect(`${step.title} ${step.text} ${step.why ?? ""}`, "no em dashes in UI copy").not.toMatch(/\u2014/);
      }
    }
    // Every board has at least one story.
    for (const board of boards) expect(STORIES.some((s) => s.board === board.id), board.id).toBe(true);
  });

  it("frames focus areas and trips inside sensible bounds", () => {
    for (const story of STORIES) {
      const board = boards.find((b) => b.id === story.board)!;
      const edges = routeBoard(board);
      for (const step of story.steps) {
        const area = focusArea(board, edges, step);
        expect(area.w).toBeGreaterThan(0);
        for (const [i] of (step.hops ?? []).entries()) expect(tripArea(board, edges, step.hops!, i)).not.toBeNull();
      }
    }
  });
});

describe("data model board", () => {
  it("is read from the Drizzle schema", () => {
    const tables = readSchema();
    const names = tables.map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(["users", "games", "agent_runs", "provider_keys", "spark_ledger"]));
    const games = tables.find((t) => t.name === "games")!;
    expect(games.refs).toContainEqual({ column: "owner_id", table: "users", onDelete: "cascade" });
    expect(games.columns.find((c) => c.name === "id")?.key).toBe("pk");
    expect(dataBoard.nodes.map((n) => n.id).sort()).toEqual([...names].sort());
    expect(dataBoard.edges.map((e) => e.id)).toContain("fk-games-owner_id");
  });

  it("lays tables out by foreign key depth", () => {
    const tables: TableInfo[] = [
      { name: "a", columns: [{ name: "id", type: "uuid", key: "pk" }], refs: [], uniques: [] },
      { name: "b", columns: [{ name: "a_id", type: "uuid", key: "fk" }], refs: [{ column: "a_id", table: "a" }], uniques: [] },
      { name: "c", columns: [{ name: "b_id", type: "uuid", key: "fk" }], refs: [{ column: "b_id", table: "b" }, { column: "self", table: "c" }], uniques: [] },
    ];
    expect(Object.fromEntries(tableDepths(tables))).toEqual({ a: 0, b: 1, c: 2 });
    const board = buildDataBoard(tables);
    const x = (id: string) => board.nodes.find((n) => n.id === id)!.x;
    expect(x("a")).toBeLessThan(x("b"));
    expect(x("b")).toBeLessThan(x("c"));
    expect(board.edges.map((e) => e.id)).toEqual(["fk-b-a_id", "fk-c-b_id"]);
  });

  it("lets the owning side decide when an optional pointer closes a cycle", () => {
    const pk = { name: "id", type: "uuid", key: "pk" as const };
    const tables: TableInfo[] = [
      { name: "users", columns: [pk], refs: [], uniques: [] },
      {
        name: "games",
        columns: [pk],
        refs: [
          { column: "owner_id", table: "users", onDelete: "cascade" },
          { column: "published_build_id", table: "builds", onDelete: "set null" },
        ],
        uniques: [],
      },
      { name: "builds", columns: [pk], refs: [{ column: "game_id", table: "games", onDelete: "cascade" }], uniques: [] },
    ];
    // Same answer whichever table the walk starts from.
    expect(Object.fromEntries(tableDepths(tables))).toEqual({ users: 0, games: 1, builds: 2 });
    expect(Object.fromEntries(tableDepths([...tables].reverse()))).toEqual({ users: 0, games: 1, builds: 2 });
    const board = buildDataBoard(tables);
    const pointer = board.edges.find((e) => e.id === "fk-games-published_build_id")!;
    expect(pointer.from[1]).toBe("right");
    expect(pointer.to[1]).toBe("left");
  });

  it("shows key columns first and caps the rest", () => {
    const columns = [
      ...Array.from({ length: 10 }, (_, i) => ({ name: `c${i}`, type: "text" })),
      { name: "owner", type: "text", key: "fk" as const },
      { name: "id", type: "uuid", key: "pk" as const },
    ];
    const { shown, hidden } = visibleColumns({ name: "t", columns, refs: [], uniques: [] });
    expect(shown.slice(0, 2).map((c) => c.name)).toEqual(["id", "owner"]);
    expect(shown.length + hidden).toBe(12);
    expect(hidden).toBeGreaterThan(0);
  });
});

describe("architecture packet tags", () => {
  it("moves a resting tag off the box it would cover", () => {
    const box = { x: 0, y: 0, w: 200, h: 60 };
    // Packet just under the box: above would cover it, below is clear.
    const tag = placeTag("edit_file", { x: 100, y: 80 }, [box]);
    expect(overlapArea(tag, box)).toBe(0);
    expect(tag.y).toBe(98);
  });

  it("rests every packet tag on the boards clear of box text", () => {
    const overlaps: string[] = [];
    for (const board of DRAWN_BOARDS) {
      const edges = new Map(routeBoard(board).map((e) => [e.id, e]));
      const obstacles = tagObstacles(board.nodes);
      for (const story of STORIES.filter((s) => s.board === board.id)) {
        for (const step of story.steps) {
          const hops = step.hops ?? [];
          const resting = restingProgress(hops);
          hops.forEach((hop, i) => {
            const edge = edges.get(hop.edge);
            if (!hop.label || !edge) return;
            const at = pointAlong(edge.points, edge.length * (hop.back ? 1 - resting[i] : resting[i]));
            const tag = placeTag(hop.label, at, obstacles);
            const covered = obstacles.reduce((sum, o) => sum + overlapArea(tag, o), 0);
            // A sliver across a box border is fine; covering a line of text is not.
            if (covered > tag.h * 24) overlaps.push(`${board.id} / ${step.title}: "${hop.label}"`);
          });
        }
      }
    }
    // Packets on a short edge between two side-by-side boxes: the gap is narrower
    // than the tag, so it has to cross a box edge. Anything new here is a regression.
    expect(overlaps).toEqual([
      'system / Runs go to a queue: "agent_runs"',
      'system / Money only moves on signed webhooks: "ledger + wallet"',
      'system / Published games need no sandbox: "/play/<id>/b/<key>/"',
      'run / A worker dies: "stale"',
      'security / And the browser side: "/p/<id>-<secret>/"',
      'security / Signed, then recorded once: "order.paid"',
    ]);
  });
});
