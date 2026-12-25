import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.PLATFORM_ANTHROPIC_API_KEY = "sk-platform-test";
});

vi.mock("@clerk/nextjs/server", () => ({
  auth: async () => ({ userId: null, orgId: null, redirectToSignIn: () => {} }),
  currentUser: async () => null,
}));

import { db } from "@/lib/db";
import { messages } from "@/lib/db/schema";
import { MemoryBus } from "@/lib/server/agent/bus";
import type { VerifyResult } from "@/lib/server/agent/playtest";
import { setAgentRuntimeForTests } from "@/lib/server/agent/queue";
import { executeRun, type RunnerDeps } from "@/lib/server/agent/runner";
import { createRun } from "@/lib/server/agent/service";
import { setSandboxClientForTests } from "@/lib/server/sandbox/service";
import { getWallet } from "@/lib/server/billing/wallet";
import type { MessagePart } from "@/lib/workspace/types";

import { call, fakeSandbox, finish, scriptedModel, text } from "./support/agent";
import { createGame, createUser } from "./support/factories";

const brief = {
  title: "Frostfall Dash",
  pitch: "A fox races through a snowy pine forest at dusk, dodging logs and sleds.",
  loop: "endless-runner: switch lanes, jump logs, roll under branches, grab acorns, outrun the yeti.",
  goal: "Run as far as you can",
  challenge: "The blizzard gets thicker the longer you run",
  controls: [{ keys: ["Left", "Right"], action: "Change lane" }],
  world: "Snowy pine forest at dusk",
  style: "cozy winter",
  feel: "Fast and cozy",
};

let bus: MemoryBus;
let sandbox: ReturnType<typeof fakeSandbox>;
let running: Promise<unknown>[];

function verifyResult(over: Partial<VerifyResult> = {}): VerifyResult {
  return {
    report: { verdict: "pass", checks: [{ id: "boot", label: "Boots", state: "pass" }], problems: [] },
    typecheck: { ok: true, errors: [], durationMs: 1 },
    thumbnail: null,
    screenshots: { started: null, input: null },
    telemetry: { state: "playing", data: { weather: "snow", weatherCount: 800 } },
    durationMs: 1,
    ...over,
  };
}

function runWithModel(model: ReturnType<typeof scriptedModel>["model"], extra: Partial<RunnerDeps> = {}) {
  setAgentRuntimeForTests({
    bus,
    inline: (runId) => {
      const p = executeRun(runId, { bus, modelFor: () => model, sandbox: () => sandbox.client, heartbeatMs: 50, playtest: null, visualReview: false, ...extra });
      running.push(p);
      return p;
    },
  });
}

async function playtestParts(gameId: string) {
  const rows = await db().select().from(messages).where(eq(messages.gameId, gameId)).orderBy(messages.createdAt);
  return rows.flatMap((r) => (r.parts ?? []) as MessagePart[]).flatMap((p) => (p.type === "playtest" ? [p] : []));
}

async function approveWith(steps: Parameters<typeof scriptedModel>[0], extra: Partial<RunnerDeps>) {
  await createUser("user_t");
  const game = await createGame("user_t");
  await getWallet("user_t");
  runWithModel(scriptedModel([[call("b1", "propose_brief", { brief }), finish("tool-calls")]]).model);
  await createRun("user_t", game.id, { kind: "prompt", text: "snowy dusk fox runner" });
  await Promise.all(running);
  running = [];
  const second = scriptedModel(steps);
  runWithModel(second.model, extra);
  await createRun("user_t", game.id, { kind: "approve" });
  await Promise.all(running);
  return Object.assign(second, { gameId: game.id });
}

beforeEach(() => {
  bus = new MemoryBus();
  sandbox = fakeSandbox({ "package.json": "{}", "src/main.ts": "start()", "vite.config.ts": "old" });
  running = [];
  setSandboxClientForTests(sandbox.client);
});

afterEach(() => {
  setAgentRuntimeForTests(null);
  setSandboxClientForTests(null);
});

describe("theme compiler in the runner", () => {
  it("sends theme drift back as fix tasks once, then saves", async () => {
    const verify = vi.fn(async () => verifyResult({ telemetry: { state: "playing", data: { weather: "none", weatherCount: 0 } } }));
    const second = await approveWith(
      [
        [call("k1", "checkpoint", { label: "First try" }), finish("tool-calls")],
        [call("k2", "checkpoint", { label: "Second try" }), finish("tool-calls")],
        [...text("t1", "Saved."), finish("stop")],
      ],
      { verify },
    );
    const afterFirst = JSON.stringify(second.model.doStreamCalls[1]!.prompt);
    expect(afterFirst).toContain("Theme check: the game drifted from the theme spec");
    expect(afterFirst).toContain("The snow weather from the theme isn't on screen");
    const afterSecond = JSON.stringify(second.model.doStreamCalls[2]!.prompt);
    expect(afterSecond).toMatch(/saved\\?":true/);
    expect(afterSecond).toContain("Theme: The snow weather");
    expect(sandbox.snapshots).toEqual(["v1"]);
    expect(sandbox.files.get("src/game/theme.ts")).toContain('kind: "snow"');
  });

  it("puts back the compiled theme, not the raw template, when an edit breaks it", async () => {
    const verify = vi.fn(async () => {
      const theme = sandbox.files.get("src/game/theme.ts") ?? "";
      return theme.includes("BROKEN")
        ? verifyResult({
            report: { verdict: "fail", checks: [{ id: "typecheck", label: "Types", state: "fail" }], problems: ["src/game/theme.ts(1,1): error TS1005"] },
            typecheck: { ok: false, errors: ["src/game/theme.ts(1,1): error TS1005: ';' expected."], durationMs: 1 },
          })
        : verifyResult();
    });
    await approveWith(
      [
        [
          call("w1", "write_file", { path: "src/game/theme.ts", content: "BROKEN export const THEME = {" }),
          finish("tool-calls"),
        ],
        [...text("t1", "Done."), finish("stop")],
      ],
      { verify },
    );
    const theme = sandbox.files.get("src/game/theme.ts")!;
    expect(theme).not.toContain("BROKEN");
    expect(theme).toContain('title: "Frostfall Dash"');
    expect(theme).toContain('"kenney-cube-pets/animal-fox"');
    expect(theme).not.toContain('"Rail Rush"');
    expect(sandbox.snapshots.length).toBe(1);
  });

  it("falls back to the untouched template when the compiled theme itself does not build", async () => {
    const verify = vi.fn(async () => {
      const theme = sandbox.files.get("src/game/theme.ts") ?? "";
      return theme.includes("Frostfall Dash")
        ? verifyResult({
            report: { verdict: "fail", checks: [{ id: "typecheck", label: "Types", state: "fail" }], problems: ["src/game/theme.ts(3,1): error TS2322"] },
            typecheck: { ok: false, errors: ["src/game/theme.ts(3,1): error TS2322: Type 'string' is not assignable."], durationMs: 1 },
          })
        : verifyResult({ telemetry: null });
    });
    const second = await approveWith([[...text("t1", "Done."), finish("stop")]], { verify });
    const theme = sandbox.files.get("src/game/theme.ts")!;
    expect(theme).not.toContain("Frostfall Dash");
    expect(theme).toContain('"Rail Rush"');
    expect(sandbox.snapshots).toEqual(["v1"]);
    const verdicts = await Promise.all(verify.mock.results.map((r) => r.value as Promise<VerifyResult>));
    expect(verdicts.at(-1)!.report.verdict).toBe("pass");
    expect(second.model.doStreamCalls.length).toBeGreaterThan(0);
  });

  it("runs the theme check on the salvage save too, as a warning", async () => {
    const verify = vi.fn(async () => {
      const theme = sandbox.files.get("src/game/theme.ts") ?? "";
      return theme.includes("BROKEN")
        ? verifyResult({
            report: { verdict: "fail", checks: [{ id: "typecheck", label: "Types", state: "fail" }], problems: ["src/game/theme.ts(1,1): error TS1005"] },
            typecheck: { ok: false, errors: ["src/game/theme.ts(1,1): error TS1005: ';' expected."], durationMs: 1 },
          })
        : verifyResult({ telemetry: { state: "playing", data: { weather: "none", weatherCount: 0 } } });
    });
    const run = await approveWith(
      [
        [call("w1", "write_file", { path: "src/game/theme.ts", content: "BROKEN export const THEME = {" }), finish("tool-calls")],
        [...text("t1", "Done."), finish("stop")],
      ],
      { verify },
    );
    expect(sandbox.snapshots).toEqual(["v1"]);
    const parts = await playtestParts(run.gameId);
    const salvage = parts.at(-1)!;
    const theme = salvage.checks.find((c) => c.id === "theme");
    expect(theme?.state).toBe("warn");
    expect(theme?.detail).toContain("snow weather");
    expect(salvage.state).toBe("warned");
  });

  it("can be turned off, leaving the template's own theme", async () => {
    await approveWith([[...text("t1", "Ok."), finish("stop")]], { themeCompiler: false });
    expect(sandbox.files.get("src/game/.theme.json")).toBeUndefined();
    expect(sandbox.files.get("src/game/theme.ts")).toContain('"Rail Rush"');
  });
});
