import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.PLATFORM_ANTHROPIC_API_KEY = "sk-platform-test";
});

vi.mock("@clerk/nextjs/server", () => ({
  auth: async () => ({ userId: null, orgId: null, redirectToSignIn: () => {} }),
  currentUser: async () => null,
}));

import { eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { gameVersions, messages } from "@/lib/db/schema";
import type { RunMetrics } from "@/lib/server/agent/budget";
import { MemoryBus } from "@/lib/server/agent/bus";
import { fastCheck } from "@/lib/server/agent/fastcheck";
import type { VerifyResult } from "@/lib/server/agent/playtest";
import { setAgentRuntimeForTests } from "@/lib/server/agent/queue";
import { executeRun, type RunnerDeps } from "@/lib/server/agent/runner";
import { createRun } from "@/lib/server/agent/service";
import { getTemplate } from "@/lib/server/agent/templates";
import { getWallet } from "@/lib/server/billing/wallet";
import { setSandboxClientForTests } from "@/lib/server/sandbox/service";

import { call, fakeSandbox, finish, scriptedModel, text } from "./support/agent";
import { createGame, createUser } from "./support/factories";

const runnerBrief = {
  title: "Neon Rooftop Run",
  pitch: "A neon cyberpunk rooftop runner: a robot cat dashes across glowing rooftops dodging maglev trains.",
  loop: "endless-runner: switch lanes, jump and roll past maglevs, grab data chips, outrun the drone.",
  goal: "Run as far as you can",
  challenge: "Faster every minute",
  controls: [{ keys: ["Left", "Right"], action: "Change lane" }, { keys: ["Up"], action: "Jump" }],
  world: "Rain-slick rooftops at night",
  style: "neon-synthwave",
  feel: "Fast and slick",
};

const shooterBrief = {
  title: "Hive Breaker",
  pitch: "Top-down arena shooter in a glowing beehive: blast drone swarms, survive the waves.",
  loop: "arena-shooter: move, aim, shoot drones, survive waves",
  goal: "Survive 10 waves",
  challenge: "Bigger swarms every wave",
  controls: [{ keys: ["WASD"], action: "Move" }, { keys: ["Mouse"], action: "Aim and shoot" }],
  world: "A honeycomb arena",
  style: "neon-synthwave",
  feel: "Punchy",
};

const runner = getTemplate("runner")!;
const original = (path: string) => runner.files.find((f) => f.path === path)!.content;

let bus: MemoryBus;
let sandbox: ReturnType<typeof fakeSandbox>;
let running: Promise<unknown>[];
let summaries: { metrics: RunMetrics }[];

function codeOf(files: Map<string, string>) {
  return new Map([...files].filter(([p]) => p.startsWith("src/") && /\.ts$/.test(p)));
}

async function fakeVerify(): Promise<VerifyResult> {
  const code = codeOf(sandbox.files);
  const errors = [...code.keys()].filter((p) => !p.startsWith("src/kit/")).flatMap((p) => fastCheck(p, code).errors);
  const unique = [...new Set(errors)];
  return {
    report: {
      verdict: unique.length ? "fail" : "pass",
      checks: [{ id: "typecheck", label: "TypeScript", state: unique.length ? "fail" : "pass" }],
      problems: unique,
    },
    typecheck: { ok: unique.length === 0, errors: unique, durationMs: 1 },
    thumbnail: null,
    screenshots: { started: null, input: null },
    durationMs: 1,
  };
}

function installModel(model: ReturnType<typeof scriptedModel>["model"], extra: Partial<RunnerDeps> = {}) {
  setAgentRuntimeForTests({
    bus,
    inline: (runId) => {
      const p = executeRun(runId, { bus, modelFor: () => model, sandbox: () => sandbox.client, heartbeatMs: 50, verify: fakeVerify, visualReview: false, ...extra }).then((s) => {
        if (s) summaries.push(s);
        return s;
      });
      running.push(p);
      return p;
    },
  });
}

async function briefAndApprove(brief: typeof runnerBrief, steps: Parameters<typeof scriptedModel>[0], extra: Partial<RunnerDeps> = {}) {
  await createUser("user_c");
  const game = await createGame("user_c");
  await getWallet("user_c");
  installModel(scriptedModel([[call("b1", "propose_brief", { brief }), finish("tool-calls")]]).model);
  await createRun("user_c", game.id, { kind: "prompt", text: brief.pitch });
  await Promise.all(running);
  running = [];
  summaries = [];
  const model = scriptedModel(steps);
  installModel(model.model, extra);
  await createRun("user_c", game.id, { kind: "approve" });
  await Promise.all(running);
  const versions = await db().select().from(gameVersions).where(eq(gameVersions.gameId, game.id));
  const rows = await db().select().from(messages).where(eq(messages.gameId, game.id));
  const parts = rows.filter((r) => r.role === "assistant").at(-1)?.parts ?? [];
  return { game, model, versions, parts, metrics: summaries[0]!.metrics };
}

beforeEach(() => {
  bus = new MemoryBus();
  sandbox = fakeSandbox({ "package.json": "{}", "src/main.ts": "start()", "vite.config.ts": "old" });
  running = [];
  summaries = [];
  setSandboxClientForTests(sandbox.client);
});

afterEach(() => {
  setAgentRuntimeForTests(null);
  setSandboxClientForTests(null);
});

const rethemed = () =>
  original("src/game/theme.ts")
    .replace('"Rail Rush"', '"Neon Rooftop Run"')
    .replace('"rail-rush"', '"neon-rooftop-run"')
    .replace("Dodge the trains. Grab the coins. Don't get caught.", "Dash the rooftops. Grab data chips.")
    .replace(/#[0-9a-f]{6}/g, "#ff2bd6");

describe("runs converge (scripted failure modes)", { timeout: 30_000 }, () => {
  it("a model that reads everything gets outlines, a budget nudge, and still ends with a saved version", async () => {
    const owned = runner.files.map((f) => f.path).filter((p) => p.startsWith("src/game/") && !["src/game/theme.ts", "src/game/config.ts", "src/game/hook.ts", "src/game/missions.ts", "src/game/powerups.ts", "src/game/ui.ts"].includes(p));
    const reads = ["src/main.ts", ...owned].map((p, i) => [call(`r${i}`, "read_file", { path: p }), finish("tool-calls")]);
    const { versions, model, metrics } = await briefAndApprove(runnerBrief, reads, { maxSteps: 10 });
    const second = JSON.stringify(model.model.doStreamCalls[1]!.prompt);
    expect(second).toContain("template-owned and works as is");
    expect(second).not.toContain("const rand = Math.random;");
    const late = JSON.stringify(model.model.doStreamCalls.at(-1)!.prompt);
    expect(late).toContain("steps spent looking around");
    expect(late).toContain("WRAP UP");
    expect(versions.map((v) => v.number)).toEqual([1]);
    expect(metrics).toMatchObject({ mode: "template", steps: 10, salvaged: "as-is" });
    expect(metrics.guardedReads).toBeGreaterThanOrEqual(8);
  });

  it("a failing edit loop is broken with guidance, and a broken import is undone so v1 still saves", async () => {
    const badEdit = { path: "src/main.ts", edits: [{ find: "import { Chaser } from './game/chaser';", replace: "import { Chaser } from './game/drone';" }] };
    const steps = [
      [call("w1", "write_file", { path: "src/game/theme.ts", content: rethemed() }), finish("tool-calls")],
      [call("e0", "edit_file", { path: "src/main.ts", edits: [{ find: 'import { Chaser } from "./game/chaser";', replace: 'import { Chaser } from "./game/drone";' }] }), finish("tool-calls")],
      ...Array.from({ length: 6 }, (_, i) => [call(`e${i + 1}`, "edit_file", badEdit), finish("tool-calls")]),
    ];
    const { versions, model, parts, metrics } = await briefAndApprove(runnerBrief, steps, { maxSteps: 20 });
    const afterThemeWrite = JSON.stringify(model.model.doStreamCalls[1]!.prompt);
    expect(afterThemeWrite).toContain("saved v1 automatically");
    const afterBrokenImport = JSON.stringify(model.model.doStreamCalls[2]!.prompt);
    expect(afterBrokenImport).toContain("which doesn't exist");
    const loop = JSON.stringify(model.model.doStreamCalls.at(-1)!.prompt);
    expect(loop).toContain("You already sent exactly this edit");
    expect(loop).toContain("failed edits on src/main.ts");
    expect(metrics.editFailures.repeat).toBeGreaterThanOrEqual(4);
    expect(versions.map((v) => v.number)).toEqual([1]);
    expect(sandbox.files.get("src/game/theme.ts")).toContain("Neon Rooftop Run");
    expect(parts.some((p) => p.type === "notice" && /going in circles/.test(p.text))).toBe(true);
  });

  it("a run whose last edits break the build is salvaged: the broken file goes back to the template and the theme stays", async () => {
    const steps = [
      [call("w1", "write_file", { path: "src/main.ts", content: original("src/main.ts").replace('from "./game/chaser"', 'from "./game/drone"') }), finish("tool-calls")],
      [call("w2", "write_file", { path: "src/game/theme.ts", content: rethemed() }), finish("tool-calls")],
      [...text("t", "Done."), finish("stop")],
    ];
    const { versions, parts, metrics } = await briefAndApprove(runnerBrief, steps, { maxSteps: 12 });
    expect(versions.map((v) => v.number)).toEqual([1]);
    expect(sandbox.files.get("src/main.ts")).toBe(original("src/main.ts"));
    expect(sandbox.files.get("src/game/theme.ts")).toContain("Neon Rooftop Run");
    expect(metrics.salvaged).toBe("restored template modules");
    expect(parts.some((p) => p.type === "notice" && /put back src\/main\.ts/.test(p.text))).toBe(true);
  });

  it("a run that never stops polishing gets v1 early, a wrap-up order, and saves later only when improved", async () => {
    const config = original("src/game/config.ts");
    const polish = Array.from({ length: 12 }, (_, i) => [
      call(`c${i}`, "write_file", { path: "src/game/config.ts", content: config.replace("start: 12,", `start: ${13 + i},`) }),
      finish("tool-calls"),
    ]);
    const steps = [[call("w1", "write_file", { path: "src/game/theme.ts", content: rethemed() }), finish("tool-calls")], ...polish];
    const { versions, model, metrics } = await briefAndApprove(runnerBrief, steps, { maxSteps: 10 });
    expect(versions[0]!.label).toBe("First playable");
    expect(metrics.firstSaveStep).toBe(0);
    expect(metrics.timeToFirstSaveMs).not.toBeNull();
    expect(JSON.stringify(model.model.doStreamCalls.at(-1)!.prompt)).toContain("WRAP UP: step 8 of 10");
    expect(metrics.steps).toBe(10);
  });

  it("from scratch: the first version saves itself once the planned files compile", async () => {
    const files: [string, string][] = [
      ["src/game/arena.ts", "export function arena() { return 1; }\n"],
      ["src/game/player.ts", "export class Player { hp = 3; }\n"],
      ["src/game/enemies.ts", "export function spawn() { return []; }\n"],
      ["src/game/bullets.ts", "export const bullets: number[] = [];\n"],
      ["src/game/tunables.ts", "export const tunables = { speed: 6 };\n"],
      ["src/main.ts", 'import { arena } from "./game/arena";\nimport { Player } from "./game/player";\nimport { spawn } from "./game/enemies";\narena(); new Player(); spawn();\n'],
      ["src/game/hud.ts", "export function hud() {}\n"],
    ];
    const steps = [
      [call("r0", "read_file", { path: "src/kit/engine.ts" }), finish("tool-calls")],
      ...files.map(([path, content], i) => [call(`f${i}`, "write_file", { path, content }), finish("tool-calls")]),
      [call("k", "checkpoint", { label: "Hive" }), finish("tool-calls")],
      [...text("t", "Built Hive Breaker."), finish("stop")],
    ];
    const { versions, model, metrics } = await briefAndApprove(shooterBrief, steps);
    expect(metrics.mode).toBe("scratch");
    expect(versions.map((v) => v.label)).toEqual(["First playable build", "Hive"]);
    expect(JSON.stringify(model.model.doStreamCalls[1]!.prompt)).toContain("is the GameSmith kit, documented in your instructions");
    expect(JSON.stringify(model.model.doStreamCalls[1]!.prompt)).toContain("function createGame(");
    expect(JSON.stringify(model.model.doStreamCalls[7]!.prompt)).toContain("saved v1 automatically");
    expect(metrics.autosaves).toBe(1);
  });

  it("checkpoint with nothing new is refused without a playtest", async () => {
    const steps = [
      [call("w1", "write_file", { path: "src/game/theme.ts", content: rethemed() }), finish("tool-calls")],
      [call("k1", "checkpoint", { label: "Again" }), finish("tool-calls")],
      [...text("t", "Done."), finish("stop")],
    ];
    const { versions, model, metrics } = await briefAndApprove(runnerBrief, steps);
    expect(versions).toHaveLength(1);
    expect(JSON.stringify(model.model.doStreamCalls[2]!.prompt)).toContain("Nothing changed since v1");
    expect(metrics.checkpoints).toBe(1);
  });
});
