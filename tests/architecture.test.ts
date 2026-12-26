import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  addedAt,
  anchor,
  boardBounds,
  cubicOf,
  layoutProblems,
  LABEL_SIZE,
  MIN_SCREEN_TEXT,
  overlaps,
  pointOn,
  SUB_SIZE,
  visibleAt,
  type Board,
} from "@/components/architecture/board";
import { BOARDS } from "@/components/architecture/boards";
import { BRAINS } from "@/components/architecture/brains";
import { DATA } from "@/components/architecture/data";
import { SAFETY } from "@/components/architecture/safety";
import { cameraTarget, focusIds, frameView, parseHash, PHONE_WIDTH, readingTime, START, toHash } from "@/components/architecture/story";
import { LIFE } from "@/components/architecture/life";
import { SHIP } from "@/components/architecture/ship";
import { SYSTEM } from "@/components/architecture/system";
import { getModel } from "@/lib/ai/models";
import { SPARK_COST_MICRO_USD } from "@/lib/billing/pricing";
import { TRASH_DAYS } from "@/lib/games/trash";
import { budgetFor } from "@/lib/server/agent/budget";
import { HISTORY_TOKEN_BUDGET, KEEP_STEPS, SUMMARY_MAX_CHARS } from "@/lib/server/agent/compaction";
import { routeModel } from "@/lib/server/agent/router";

const boards: Board[] = BOARDS;

function copyOf(board: Board): string[] {
  return [
    board.summary,
    ...board.ideas,
    ...board.nodes.flatMap((n) => [n.title, n.sub ?? "", n.detail.what, n.detail.why]),
    ...board.edges.map((e) => e.label ?? ""),
    ...board.frames.map((f) => f.title),
    ...board.steps.flatMap((s) => [s.title, ...s.text, ...(s.how ?? []), ...(s.facts ?? []).flatMap((f) => [f.label, f.value]), s.why, s.whyNot.q, s.whyNot.a, s.fair.q, s.fair.a]),
    ...(board.numbers ? [board.numbers.title, ...board.numbers.lines] : []),
  ];
}

function source(path: string): string {
  return readFileSync(join(process.cwd(), path), "utf8");
}

function factsOf(board: Board, stepId: string): string {
  const step = board.steps.find((s) => s.id === stepId);
  if (!step) throw new Error(`${board.id} has no step ${stepId}`);
  return (step.facts ?? []).map((f) => `${f.label}: ${f.value}`).join(" | ");
}

describe("architecture geometry", () => {
  it("anchors edges on the named side of a box", () => {
    const box = { x: 10, y: 20, w: 100, h: 50 };
    expect(anchor(box, "top")).toEqual([60, 20]);
    expect(anchor(box, "right", 0.2)).toEqual([110, 30]);
    expect(anchor(box, "bottom")).toEqual([60, 70]);
    expect(anchor(box, "left")).toEqual([10, 45]);
  });

  it("curves start and end on their boxes", () => {
    const nodes = new Map(SYSTEM.nodes.map((n) => [n.id, n]));
    for (const edge of SYSTEM.edges) {
      const curve = cubicOf(edge, nodes);
      expect(pointOn(curve, 0)).toEqual(curve[0]);
      expect(pointOn(curve, 1)).toEqual(curve[3]);
    }
  });

  it("finds overlaps, and the checker catches a box dropped on another", () => {
    expect(overlaps({ x: 0, y: 0, w: 10, h: 10 }, { x: 5, y: 5, w: 10, h: 10 })).toBe(true);
    expect(overlaps({ x: 0, y: 0, w: 10, h: 10 }, { x: 30, y: 0, w: 10, h: 10 })).toBe(false);
    const moved: Board = { ...SYSTEM, nodes: SYSTEM.nodes.map((n) => (n.id === "redis" ? { ...n, x: 450, y: 210 } : n)) };
    expect(layoutProblems(moved).some((p) => p.includes("redis sits on") || p.includes("sits on redis"))).toBe(true);
  });
});

describe.each(boards.map((b) => [b.id, b] as const))("the %s board", (_, board) => {
  it("is drawn clean: no box on a box, no line through a box, no label on a box or a label", () => {
    expect(layoutProblems(board)).toEqual([]);
  });

  it("keeps board text at 12px or more when the whole map fits a 1440x900 screen", () => {
    const { k } = frameView(boardBounds(board), 1440 - 420, 900 - 57);
    expect(Math.min(SUB_SIZE, LABEL_SIZE) * k).toBeGreaterThanOrEqual(MIN_SCREEN_TEXT);
  });

  it("builds up piece by piece: every part is added exactly once, by one step", () => {
    const added = board.steps.flatMap((s) => s.adds);
    expect(new Set(added).size).toBe(added.length);
    expect(new Set(added)).toEqual(new Set([...board.nodes.map((n) => n.id), ...board.frames.map((f) => f.id)]));
    const last = visibleAt(board, board.steps.length - 1);
    expect(last).toEqual(visibleAt(board, -1));
  });

  it("only lights edges that are on screen at that step, and numbers them in order", () => {
    board.steps.forEach((step, i) => {
      const shown = visibleAt(board, i);
      for (const id of step.path) {
        expect(board.edges.some((e) => e.id === id), `${step.id} names ${id}`).toBe(true);
        expect(shown.has(id), `${step.id} lights ${id} before both ends exist`).toBe(true);
      }
      if (step.how) expect(step.how.length, `${step.id} explains every numbered edge`).toBeLessThanOrEqual(Math.max(step.path.length, 1));
      expect(addedAt(board, i).size).toBeGreaterThan(0);
    });
  });

  it("frames something new from each step on a phone", () => {
    board.steps.forEach((step, i) => {
      const area = cameraTarget(board, i, 390, 346);
      const framed = board.nodes.filter((n) => step.adds.includes(n.id) && n.x >= area.x && n.x + n.w <= area.x + area.w);
      expect(framed.length, `step ${i + 1}`).toBeGreaterThan(0);
      expect(focusIds(board, i).size).toBeGreaterThan(0);
    });
  });

  it.each([
    ["phone", 390, 346],
    ["tablet", 768, 424],
    ["desktop", 1020, 843],
  ])("keeps every step's board text at 12px or more on a %s canvas", (_, width, height) => {
    board.steps.forEach((step, i) => {
      const { k } = frameView(cameraTarget(board, i, width, height), width, height);
      expect(SUB_SIZE * k, `${step.id} at ${width}x${height}`).toBeGreaterThanOrEqual(MIN_SCREEN_TEXT);
    });
  });

  it("uses plain copy with no em dashes, and points at files that exist", () => {
    for (const text of copyOf(board)) expect(text, text).not.toMatch(/\u2014/);
    const files = [...board.steps.map((s) => s.file), ...board.nodes.flatMap((n) => (n.detail.file ? [n.detail.file] : []))];
    for (const file of files) expect(existsSync(join(process.cwd(), file)), file).toBe(true);
  });

  it("answers why and why-not for every step", () => {
    for (const step of board.steps) {
      expect(step.why.length).toBeGreaterThan(30);
      expect(step.whyNot.q).toMatch(/\?$/);
      expect(step.fair.q).toMatch(/\?$/);
    }
  });
});

describe("architecture story links", () => {
  it("round-trips #board-step links and falls back to the start", () => {
    expect(parseHash(toHash({ board: "brains", step: 3 }), boards)).toEqual({ board: "brains", step: 3 });
    expect(parseHash("#system-map", boards)).toEqual({ board: "system", step: -1 });
    expect(parseHash("#safety-1", boards)).toEqual({ board: "safety", step: 0 });
    expect(parseHash("#data-9", boards)).toEqual({ board: "data", step: 8 });
    expect(parseHash("#nope-2", boards)).toEqual(START);
    expect(parseHash("#system-99", boards)).toEqual({ board: "system", step: 0 });
    expect(PHONE_WIDTH).toBeGreaterThan(390);
  });

  it("gives each step time to be read", () => {
    for (const board of boards) for (let i = 0; i < board.steps.length; i++) expect(readingTime(board, i)).toBeGreaterThanOrEqual(6000);
  });
});

describe("architecture matches production", () => {
  const caddy = readFileSync(join(process.cwd(), "deploy/Caddyfile.gamesmith"), "utf8");
  const compose = readFileSync(join(process.cwd(), "deploy/vm/compose.yml"), "utf8");

  it("names the two hostnames Caddy really serves", () => {
    const text = copyOf(SYSTEM).join(" ");
    for (const host of ["gamesmith.sanskarshukla.com", "play-gamesmith.sanskarshukla.com"]) {
      expect(caddy).toContain(host);
      expect(text).toContain(host);
    }
  });

  it("says gVisor only because production runs sandboxes on runsc", () => {
    expect(compose).toMatch(/SANDBOX_RUNTIME: \$\{SANDBOX_RUNTIME:-runsc\}/);
    expect(SYSTEM.frames.find((f) => f.id === "host")?.title).toMatch(/gVisor/);
  });

  it("says the queue tries a job once because it does", () => {
    const queue = readFileSync(join(process.cwd(), "lib/server/agent/queue.ts"), "utf8");
    expect(queue).toMatch(/attempts: 1/);
    expect(SYSTEM.steps.find((s) => s.id === "queue")?.why).toMatch(/tried once/);
  });

  it("names the fix-round limit the runner uses", () => {
    const runner = readFileSync(join(process.cwd(), "lib/server/agent/runner.ts"), "utf8");
    expect(runner).toMatch(/maxFixRounds \?\? 2/);
    expect(BRAINS.steps.find((s) => s.id === "fix")?.text.join(" ")).toMatch(/two rounds/);
  });

  it("names the lock wait, edit slots and one-running-run index the code really uses", () => {
    const lock = readFileSync(join(process.cwd(), "lib/server/games/lock.ts"), "utf8");
    const schema = readFileSync(join(process.cwd(), "lib/db/schema.ts"), "utf8");
    expect(lock).toMatch(/n > 0 \? n : 5_000/);
    expect(lock).toMatch(/n > 0 \? n : 5;/);
    expect(schema).toContain("agent_runs_one_running_uq");
    const text = copyOf(SAFETY).join(" ");
    for (const fact of ["5 seconds", "GAME_LOCK_WAIT_MS", "GAME_EDIT_SLOTS", "agent_runs_one_running_uq"]) expect(text).toContain(fact);
  });

  it("keeps docker.sock in the manager alone and sandboxes read-only with no capabilities", () => {
    const mounts = compose.split("\n").filter((line) => line.includes("/var/run/docker.sock"));
    expect(mounts).toHaveLength(1);
    const driver = readFileSync(join(process.cwd(), "sandbox/manager/src/driver.ts"), "utf8");
    expect(driver).toMatch(/ReadonlyRootfs: true/);
    expect(driver).toMatch(/CapDrop: \["ALL"\]/);
    expect(driver).toMatch(/User: "node"/);
    expect(driver).toMatch(/Internal: true/);
  });

  it("counts the tables in the schema and the 30-day purge the way the code does", () => {
    const schema = readFileSync(join(process.cwd(), "lib/db/schema.ts"), "utf8");
    const tables = schema.match(/pgTable\(\s*"/g) ?? [];
    expect(DATA.frames[0].title).toContain(`${tables.length} tables`);
    const housekeeping = readFileSync(join(process.cwd(), "lib/server/housekeeping.ts"), "utf8");
    expect(housekeeping).toMatch(/GAME_RETENTION_DAYS = 30/);
    expect(DATA.steps.find((s) => s.id === "purge")?.text.join(" ")).toMatch(/30 days/);
  });
});

describe("architecture registry", () => {
  it("has one tab per board with unique ids, and the system map carries the numbers note", () => {
    expect(new Set(BOARDS.map((b) => b.id)).size).toBe(BOARDS.length);
    expect(new Set(BOARDS.map((b) => b.tab)).size).toBe(BOARDS.length);
    for (const board of [SYSTEM, BRAINS, LIFE, SHIP]) expect(BOARDS).toContain(board);
    expect(SYSTEM.numbers?.lines.length).toBeGreaterThanOrEqual(5);
  });

  it("gives every step that has facts a label and a value", () => {
    for (const board of BOARDS) for (const step of board.steps) for (const f of step.facts ?? []) expect(f.label && f.value, `${board.id}/${step.id}`).toBeTruthy();
  });
});

describe("architecture numbers match the code", () => {
  it("sandbox limits, idle time and file cap", () => {
    const config = source("sandbox/manager/src/config.ts");
    expect(config).toMatch(/SANDBOX_MEMORY_MB", 1024/);
    expect(config).toMatch(/SANDBOX_CPUS", 1\)/);
    expect(config).toMatch(/SANDBOX_PIDS", 256/);
    expect(config).toMatch(/SANDBOX_IDLE_MINUTES", 15/);
    expect(config).toMatch(/SANDBOX_MAX_FILE_BYTES", 2 \* 1024 \* 1024/);
    expect(config).toMatch(/SANDBOX_BUILD_TIMEOUT_SECONDS", 180/);
    expect(factsOf(SYSTEM, "sandbox")).toContain("1 CPU, 1 GB, 256 processes");
    expect(factsOf(SYSTEM, "publish")).toContain("180 s");
    expect(source("sandbox/manager/src/snapshots.ts")).toMatch(/MAX_SNAPSHOT_BYTES = 100 \* 1024 \* 1024/);
  });

  it("playtest, review and fix-round limits", () => {
    expect(source("lib/server/agent/playtest/index.ts")).toMatch(/PLAYTEST_TIMEOUT_MS\) \|\| 90_000/);
    expect(source("lib/server/agent/review.ts")).toMatch(/Math\.min\(\.\.\.values\) >= 3 && .* >= 3\.5/);
    expect(source("lib/server/agent/runner.ts")).toMatch(/MAX_SAVES_PER_RUN = 2/);
    expect(factsOf(BRAINS, "look")).toContain("every score 3+, average 3.5+");
    expect(factsOf(BRAINS, "play")).toContain("90 s");
  });

  it("step budgets, time limit and context limits", () => {
    expect([budgetFor("scratch").maxSteps, budgetFor("template").maxSteps, budgetFor("edit").maxSteps]).toEqual([50, 32, 30]);
    expect([budgetFor("scratch", undefined, "light").maxSteps, budgetFor("template", undefined, "light").maxSteps, budgetFor("edit", undefined, "light").maxSteps]).toEqual([80, 40, 36]);
    expect([budgetFor("scratch").hardCap, budgetFor("scratch", undefined, "light").hardCap]).toEqual([80, 120]);
    expect(factsOf(BRAINS, "budget")).toContain("50, 32, 30");
    expect(factsOf(BRAINS, "budget")).toContain("80, 40, 36");
    expect(source("lib/server/agent/runner.ts")).toMatch(/timeoutMs \?\? 20 \* 60_000/);
    expect([HISTORY_TOKEN_BUDGET, SUMMARY_MAX_CHARS, KEEP_STEPS]).toEqual([3_000, 2_400, 3]);
    expect(factsOf(BRAINS, "context")).toMatch(/3,000 tokens.*2,400 characters.*last 3/);
  });

  it("routes helpers the way the routing table says", () => {
    const helper = (id: string) => routeModel("plan", getModel(id)!, "credits").spec.id;
    expect(helper("anthropic/claude-sonnet-5-6")).toBe("anthropic/claude-haiku-5-5");
    expect(helper("openai/gpt-6.2-sol")).toBe("openai/gpt-6-luna");
    expect(helper("openrouter/google/gemini-4-neon")).toBe("openrouter/deepseek/deepseek-v4.1-flash");
    expect(routeModel("code", getModel("anthropic/claude-opus-5-6")!, "credits").spec.id).toBe("anthropic/claude-opus-5-6");
    expect(SPARK_COST_MICRO_USD).toBe(500);
    expect(factsOf(SYSTEM, "ai")).toContain("$0.0005");
  });

  it("trash, sweeps, builds and the table count", () => {
    expect(TRASH_DAYS).toBe(30);
    expect(source("lib/server/housekeeping.ts")).toMatch(/GAME_RETENTION_DAYS = 30/);
    expect(source("lib/server/games/lock.ts")).toMatch(/RUN_STALE_MS = 3 \* 60_000/);
    expect(source("worker/main.mts")).toMatch(/setInterval\(sweep, 60_000\)/);
    expect(source("worker/main.mts")).toMatch(/setInterval\(housekeeping, 10 \* 60_000\)/);
    const publish = source("lib/server/games/publish.ts");
    expect(publish).toMatch(/KEEP_BUILDS = 3/);
    expect(publish).toMatch(/MAX_BUILD_FILES = 2000/);
    const tables = source("lib/db/schema.ts").match(/= pgTable\(/g) ?? [];
    expect(tables.length).toBe(36);
    expect(factsOf(SYSTEM, "versions")).toContain("Tables: 36");
    expect(factsOf(SYSTEM, "running")).toContain("30 days");
  });

  it("deploy.sh health checks, drain and kept dumps", () => {
    const deploy = source("scripts/deploy.sh");
    expect(deploy).toMatch(/GAMESMITH_TRIES:-60/);
    expect(deploy).toMatch(/sleep 2/);
    expect(deploy).toMatch(/drain="\$\{drain:-300\}"/);
    expect(deploy).toMatch(/tail -n \+11/);
    expect(deploy).toMatch(/\^\[0-9a-f\]\{40\}\$/);
    expect(deploy).toMatch(/docker stop -t 30/);
    expect(factsOf(SHIP, "swap")).toMatch(/60, 2 s apart.*300 s/);
    expect(factsOf(SHIP, "ssh")).toContain("40 character commit id");
  });
});

