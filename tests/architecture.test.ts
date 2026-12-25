import { existsSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { ROLE_FONT, TITLE_FONT, NOTE_FONT } from "@/components/architecture/flow-board";
import {
  findWire,
  LABEL_FONT,
  pointAlong,
  polylineLength,
  roundedPath,
  routeScene,
  sceneProblems,
  segmentsCross,
  simplify,
  wirePoints,
} from "@/components/architecture/geometry";
import { fromHash, move, readingTime, steppedProgress, timeHops, toHash } from "@/components/architecture/playback";
import { readSchema } from "@/components/architecture/schema";
import { messagePoints, sequenceLayout } from "@/components/architecture/sequence-board";
import type { FlowView, SequenceView, View } from "@/components/architecture/types";
import { DRAWN_VIEWS } from "@/components/architecture/views";
import { buildDataView, CLUSTERS, mainParent } from "@/components/architecture/views/data";

const tables = readSchema();
const dataView = buildDataView(tables);
const views: View[] = [...DRAWN_VIEWS, dataView];
const flows = views.filter((v): v is FlowView => v.kind === "flow");
const sequences = views.filter((v): v is SequenceView => v.kind === "sequence");
const SMALLEST_SCALE = 0.89;

function copyOf(view: View): string[] {
  const steps = view.steps.map((s) => `${s.title} ${s.text} ${s.why ?? ""}`);
  if (view.kind === "sequence") return [...steps, ...view.actors.flatMap((a) => [a.title, a.role, a.detail.what, a.detail.why]), ...view.messages.map((m) => m.label)];
  return [...steps, ...Object.values(view.parts).flatMap((p) => [p.title, p.role, p.detail.what, p.detail.why]), ...view.steps.flatMap((s) => (s.hops ?? []).map((h) => h.label))];
}

describe("architecture geometry", () => {
  it("routes straight when boxes share a row and bends at right angles otherwise", () => {
    const a = { x: 0, y: 0, w: 100, h: 60 };
    expect(wirePoints(a, { x: 200, y: 10, w: 100, h: 60 }, { a: "a", b: "b" })).toEqual([
      { x: 100, y: 35 },
      { x: 200, y: 35 },
    ]);
    const bent = wirePoints(a, { x: 200, y: 200, w: 100, h: 60 }, { a: "a", b: "b", from: "bottom", to: "left" });
    expect(bent).toEqual([
      { x: 50, y: 60 },
      { x: 50, y: 230 },
      { x: 200, y: 230 },
    ]);
    for (let i = 1; i < bent.length; i++) expect(bent[i].x === bent[i - 1].x || bent[i].y === bent[i - 1].y).toBe(true);
  });

  it("drops duplicate and collinear points", () => {
    expect(simplify([{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 10 }])).toEqual([
      { x: 0, y: 0 },
      { x: 20, y: 0 },
      { x: 20, y: 10 },
    ]);
  });

  it("walks a polyline and rounds corners without overshooting", () => {
    const points = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 50 }];
    expect(polylineLength(points)).toBe(150);
    expect(pointAlong(points, 125)).toEqual({ x: 100, y: 25 });
    expect(pointAlong(points, 999)).toEqual({ x: 100, y: 50 });
    expect(roundedPath([{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 100 }])).toBe("M0 0L4 0Q8 0 8 4L8 100");
  });

  it("detects crossings, and catches a wire through a box", () => {
    expect(segmentsCross({ x: 0, y: 5 }, { x: 10, y: 5 }, { x: 5, y: 0 }, { x: 5, y: 10 })).toBe(true);
    expect(segmentsCross({ x: 0, y: 5 }, { x: 10, y: 5 }, { x: 10, y: 0 }, { x: 10, y: 10 })).toBe(false);
    const problems = sceneProblems(
      {
        id: "t",
        title: "t",
        bands: [],
        parts: [
          { id: "a", x: 0, y: 0, w: 50, h: 50 },
          { id: "b", x: 300, y: 0, w: 50, h: 50 },
          { id: "c", x: 150, y: 0, w: 50, h: 50 },
        ],
        wires: [{ a: "a", b: "b", label: "hello" }],
      },
      400,
      100,
    );
    expect(problems).toContain("a>b runs through c");
  });
});

describe("architecture playback", () => {
  it("steps within a view and stops at both ends", () => {
    const view = views[0];
    expect(move(views, { view: 0, step: 0 }, 1)).toEqual({ view: 0, step: 1 });
    expect(move(views, { view: 0, step: 0 }, -1)).toEqual({ view: 0, step: 0 });
    const last = view.steps.length - 1;
    expect(move(views, { view: 0, step: last }, 1)).toEqual({ view: 0, step: last });
  });

  it("round-trips deep links and ignores bad ones", () => {
    views.forEach((view, index) => {
      const place = { view: index, step: view.steps.length - 1 };
      expect(fromHash(views, toHash(views, place))).toEqual(place);
    });
    expect(fromHash(views, "#security")).toEqual({ view: 3, step: 0 });
    expect(fromHash(views, "#system-99")).toEqual({ view: 0, step: 0 });
    expect(fromHash(views, "#nope-1")).toBeNull();
    expect(fromHash(views, "")).toBeNull();
  });

  it("times hops one after another and moves packets in whole frames", () => {
    const { timed, total } = timeHops([0, 1000]);
    expect(timed[0]).toEqual({ start: 0, end: 650 });
    expect(timed[1].start).toBe(770);
    expect(timed[1].end).toBe(770 + 1300);
    expect(total).toBe(2070);
    expect(steppedProgress({ start: 100, end: 1100 }, 50)).toBeNull();
    expect(steppedProgress({ start: 100, end: 1100 }, 600, 4)).toBe(0.5);
    expect(steppedProgress({ start: 100, end: 1100 }, 640, 4)).toBe(0.5);
  });

  it("gives longer steps more reading time and waits for the animation", () => {
    expect(readingTime("word ".repeat(60), 0)).toBeGreaterThan(readingTime("short", 0));
    expect(readingTime("short", 9000)).toBe(10600);
  });
});

describe("architecture views", () => {
  it("have unique ids that work in #view-step links", () => {
    expect(views.map((v) => v.id)).toEqual(["system", "run", "brain", "security", "data"]);
    for (const view of views) expect(view.id).toMatch(/^[a-z][a-z0-9]*$/);
  });

  it("keep every rendered text at 12px or more on the smallest desktop board", () => {
    for (const size of [TITLE_FONT - 1, ROLE_FONT, NOTE_FONT, LABEL_FONT]) expect(size * SMALLEST_SCALE).toBeGreaterThanOrEqual(12);
    for (const view of views) expect((1280 - 320 - 40) / view.width).toBeGreaterThanOrEqual(SMALLEST_SCALE - 0.03);
  });

  it("open on a small overview of 5 to 8 boxes", () => {
    for (const view of flows) {
      const root = view.scenes.find((s) => s.id === view.root)!;
      expect(root.parts.length, view.id).toBeLessThanOrEqual(view.id === "system" || view.id === "data" ? 8 : 26);
    }
    const system = flows.find((v) => v.id === "system")!;
    expect(system.scenes.find((s) => s.id === "overview")!.parts.length).toBeGreaterThanOrEqual(5);
  });

  it("draw every scene clean: inside the board, no overlaps, no wire through a box, no crossings, labels clear", () => {
    const problems: string[] = [];
    for (const view of flows) for (const scene of view.scenes) problems.push(...sceneProblems(scene, view.width, view.height).map((p) => `${view.id}/${scene.id}: ${p}`));
    expect(problems).toEqual([]);
  });

  it("only place parts that are described, and every group opens a scene that exists", () => {
    for (const view of flows) {
      const sceneIds = new Set(view.scenes.map((s) => s.id));
      expect(sceneIds.size).toBe(view.scenes.length);
      for (const scene of view.scenes) {
        const ids = scene.parts.map((p) => p.id);
        expect(new Set(ids).size, `${view.id}/${scene.id}`).toBe(ids.length);
        for (const id of ids) expect(view.parts[id], `${view.id}/${scene.id}/${id}`).toBeDefined();
        if (scene.parent) {
          expect(sceneIds.has(scene.parent)).toBe(true);
          expect(view.parts[scene.group!].expands).toBe(scene.id);
        }
      }
      for (const [id, info] of Object.entries(view.parts)) if (info.expands) expect(sceneIds.has(info.expands), `${view.id}/${id}`).toBe(true);
    }
  });

  it("tour steps only travel along wires that exist in their scene", () => {
    for (const view of flows) {
      for (const step of view.steps) {
        const scene = view.scenes.find((s) => s.id === step.scene);
        expect(scene, `${view.id}: ${step.title}`).toBeDefined();
        const routed = routeScene(scene!);
        for (const hop of step.hops ?? []) expect(findWire(routed, hop.from, hop.to), `${view.id}: "${step.title}" ${hop.from} to ${hop.to}`).not.toBeNull();
        for (const id of step.lit ?? []) expect(scene!.parts.some((p) => p.id === id)).toBe(true);
      }
    }
  });

  it("sequence steps name real messages between real actors, and labels fit their arrows", () => {
    for (const view of sequences) {
      const actors = new Set(view.actors.map((a) => a.id));
      const phases = new Set(view.phases.map((p) => p.id));
      const layout = sequenceLayout(view);
      for (const message of view.messages) {
        expect(actors.has(message.from) && actors.has(message.to), message.id).toBe(true);
        expect(phases.has(message.phase), message.id).toBe(true);
        const [a, b] = messagePoints(layout, message);
        expect(message.label.length * 7.2, message.id).toBeLessThan(Math.abs(b.x - a.x) + 8);
      }
      expect(layout.bottom).toBeLessThanOrEqual(view.height);
      const ids = new Set(view.messages.map((m) => m.id));
      for (const step of view.steps) for (const id of step.messages) expect(ids.has(id), `${step.title}: ${id}`).toBe(true);
    }
  });

  it("use plain copy with no em dashes, and point at files that exist", () => {
    for (const view of views) {
      for (const text of copyOf(view)) expect(text, view.id).not.toMatch(/\u2014/);
      const files = view.kind === "sequence" ? [...view.actors.map((a) => a.detail.file), ...view.steps.map((s) => s.file)] : [...Object.values(view.parts).map((p) => p.detail.file), ...view.steps.map((s) => s.file)];
      for (const file of files.filter((f): f is string => !!f)) expect(existsSync(join(process.cwd(), file)), `${view.id}: ${file}`).toBe(true);
    }
  });

  it("describe production as it runs: Caddy on the VM and the two hostnames", () => {
    const caddy = flows.find((v) => v.id === "system")!.parts.caddy.detail;
    expect(caddy.what).toContain("gamesmith.sanskarshukla.com");
    expect(caddy.what).toContain("play-gamesmith.sanskarshukla.com");
    expect(caddy.file).toBe("deploy/Caddyfile.gamesmith");
  });
});

describe("data model view", () => {
  it("puts every table from the Drizzle schema in exactly one group", () => {
    const names = tables.map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(["users", "games", "agent_runs", "provider_keys", "spark_ledger"]));
    const grouped = CLUSTERS.flatMap((c) => c.tables);
    expect(new Set(grouped).size).toBe(grouped.length);
    expect([...grouped].sort()).toEqual([...names].sort());
  });

  it("shows each table once inside its group, with all of its columns in the details", () => {
    for (const table of tables) {
      const cluster = CLUSTERS.find((c) => c.tables.includes(table.name))!;
      const scene = dataView.scenes.find((s) => s.id === `cluster-${cluster.id}`)!;
      expect(scene.parts.filter((p) => p.id === table.name && p.tone !== "context")).toHaveLength(1);
      expect(dataView.parts[table.name].detail.columns).toEqual(table.columns);
    }
  });

  it("draws a line for each table's main parent, backed by a real foreign key", () => {
    for (const cluster of CLUSTERS) {
      const scene = dataView.scenes.find((s) => s.id === `cluster-${cluster.id}`)!;
      for (const wire of scene.wires) {
        const child = tables.find((t) => t.name === wire.b)!;
        expect(child.refs.some((r) => r.table === wire.a), `${wire.a} to ${wire.b}`).toBe(true);
        expect(mainParent(child, cluster, tables)).toBe(wire.a);
      }
    }
  });

  it("backs every overview line with at least one foreign key between the two groups", () => {
    const overview = dataView.scenes.find((s) => s.id === "clusters")!;
    for (const wire of overview.wires) {
      const from = CLUSTERS.find((c) => `c-${c.id}` === wire.a)!;
      const to = CLUSTERS.find((c) => `c-${c.id}` === wire.b)!;
      const linked = tables.some((t) => to.tables.includes(t.name) && t.refs.some((r) => from.tables.includes(r.table)));
      expect(linked, `${wire.a} to ${wire.b}`).toBe(true);
    }
  });
});
