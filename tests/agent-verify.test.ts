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
import { agentRuns, gameVersions, messages } from "@/lib/db/schema";
import { MemoryBus } from "@/lib/server/agent/bus";
import { loadMemory } from "@/lib/server/agent/memory";
import type { VerifyResult } from "@/lib/server/agent/playtest";
import type { PlaytestReport } from "@/lib/server/agent/playtest/analysis";
import { setAgentRuntimeForTests } from "@/lib/server/agent/queue";
import { executeRun, type RunnerDeps } from "@/lib/server/agent/runner";
import { createRun } from "@/lib/server/agent/service";
import type { RunUsage } from "@/lib/server/agent/usage";
import { getWallet } from "@/lib/server/billing/wallet";
import { setSandboxClientForTests } from "@/lib/server/sandbox/service";
import type { GameBrief, MessagePart } from "@/lib/workspace/types";

import { call, fakeSandbox, finish, scriptedModel, text } from "./support/agent";
import { createGame, createUser } from "./support/factories";

let bus: MemoryBus;
let sandbox: ReturnType<typeof fakeSandbox>;
let running: Promise<unknown>[];

function use(model: ReturnType<typeof scriptedModel>["model"], extra: Partial<RunnerDeps> = {}) {
  setAgentRuntimeForTests({
    bus,
    inline: (runId) => {
      const p = executeRun(runId, { bus, modelFor: () => model, sandbox: () => sandbox.client, heartbeatMs: 50, playtest: null, ...extra });
      running.push(p);
      return p;
    },
  });
}

async function settled() {
  await Promise.all(running);
  running = [];
}

async function lastAssistant(gameId: string): Promise<MessagePart[]> {
  const rows = await db().select().from(messages).where(eq(messages.gameId, gameId)).orderBy(messages.createdAt);
  return rows.filter((r) => r.role === "assistant").at(-1)?.parts ?? [];
}

const failing: PlaytestReport = {
  verdict: "fail",
  checks: [{ id: "errors", label: "No runtime errors", state: "fail", detail: "TypeError: boom" }],
  problems: ["Runtime error(s) in the browser:\nTypeError: boom"],
};
const passing: PlaytestReport = { verdict: "pass", checks: [{ id: "errors", label: "No runtime errors", state: "pass" }], problems: [] };

function verifyWith(reports: PlaytestReport[]) {
  const seen: { attempt: number; plan: unknown }[] = [];
  const verify = async (input: { attempt: number; plan: unknown }): Promise<VerifyResult> => {
    seen.push({ attempt: input.attempt, plan: input.plan });
    return {
      report: reports[Math.min(input.attempt - 1, reports.length - 1)]!,
      typecheck: { ok: true, errors: [], durationMs: 1 },
      thumbnail: "data:image/jpeg;base64,AAAA",
      screenshots: { started: null, input: null },
      durationMs: 5,
    };
  };
  return { verify, seen };
}

beforeEach(async () => {
  bus = new MemoryBus();
  sandbox = fakeSandbox();
  running = [];
  setSandboxClientForTests(sandbox.client);
  await createUser("user_a");
  await getWallet("user_a");
});

afterEach(() => {
  setAgentRuntimeForTests(null);
  setSandboxClientForTests(null);
});

const toolResultFor = (prompt: unknown[], toolName: string) =>
  JSON.stringify(prompt.filter((m) => (m as { role: string }).role === "tool").map((m) => (m as { content: { toolName: string }[] }).content.filter((c) => c.toolName === toolName)));

describe("verification loop", () => {
  it("returns playtest problems to the model, saves only after the fix passes", async () => {
    const game = await createGame("user_a");
    const { model } = scriptedModel([
      [call("c1", "write_file", { path: "src/main.ts", content: "boom()" }), finish("tool-calls")],
      [call("c2", "checkpoint", { label: "First try" }), finish("tool-calls")],
      [call("c3", "edit_file", { path: "src/main.ts", edits: [{ find: "boom()", replace: "start()" }] }), finish("tool-calls")],
      [call("c4", "checkpoint", { label: "Fixed" }), finish("tool-calls")],
      [...text("t", "Fixed the crash, it plays now."), finish("stop")],
    ]);
    const { verify, seen } = verifyWith([failing, passing]);
    use(model, { verify });
    await createRun("user_a", game.id, { kind: "prompt", text: "build it" });
    await settled();

    expect(seen.map((s) => s.attempt)).toEqual([1, 2]);
    expect(sandbox.files.get("src/main.ts")).toBe("start()");
    const versions = await db().select().from(gameVersions).where(eq(gameVersions.gameId, game.id));
    expect(versions.map((v) => v.label)).toEqual(["Fixed"]);

    // The failed checkpoint's tool result carried the problems back to the model.
    const afterFail = model.doStreamCalls[2]!.prompt;
    expect(toolResultFor(afterFail, "checkpoint")).toContain("TypeError: boom");
    expect(toolResultFor(afterFail, "checkpoint")).toContain('"saved":false');

    const parts = await lastAssistant(game.id);
    expect(parts.map((p) => p.type)).toEqual(["tool", "playtest", "tool", "playtest", "checkpoint", "text"]);
    expect(parts[1]).toMatchObject({ type: "playtest", state: "failed", attempt: 1 });
    expect(parts[3]).toMatchObject({ type: "playtest", state: "passed", attempt: 2, thumbnail: "data:image/jpeg;base64,AAAA" });
    expect(parts[2]).toMatchObject({ tool: "edit_file", state: "done", added: 1, removed: 1 });
  });

  it("saves anyway after the fix rounds run out and remembers the issue", async () => {
    const game = await createGame("user_a");
    const { model } = scriptedModel([
      [call("c1", "checkpoint", { label: "a" }), finish("tool-calls")],
      [call("c2", "checkpoint", { label: "b" }), finish("tool-calls")],
      [call("c3", "checkpoint", { label: "c" }), finish("tool-calls")],
      [...text("t", "Saved, one problem left."), finish("stop")],
    ]);
    const { verify } = verifyWith([failing]);
    use(model, { verify, maxFixRounds: 2 });
    await createRun("user_a", game.id, { kind: "prompt", text: "go" });
    await settled();

    const versions = await db().select().from(gameVersions).where(eq(gameVersions.gameId, game.id));
    expect(versions.map((v) => v.label)).toEqual(["c"]);
    const finalResult = toolResultFor(model.doStreamCalls[3]!.prompt, "checkpoint");
    expect(finalResult).toContain('"saved":true');
    expect(finalResult).toContain("warnings");
    const memory = await loadMemory(game.id);
    expect(memory.notes.issues).toEqual(["Playtest: Runtime error(s) in the browser:"]);
  });
});

const brief: GameBrief = {
  title: "Crystal Hop",
  pitch: "Jump across floating islands collecting crystals.",
  loop: "platformer: hop, collect, reach the beacon",
  goal: "Reach the beacon",
  challenge: "Crumbling platforms",
  controls: [{ keys: ["WASD"], action: "Move" }, { keys: ["Space"], action: "Jump" }],
  world: "Floating islands",
  style: "low-poly-pastel: soft candy islands",
  feel: "Bouncy",
};

describe("visual review", () => {
  it("sends a below-the-bar review back as problems once, then saves", async () => {
    const { MockLanguageModelV4 } = await import("ai/test");
    const game = await createGame("user_a");
    const reviews = [
      { scores: { readability: 4, distinctiveness: 2, polish: 2, feel: 3, completeness: 3 }, matchesArtDirection: false, issues: ["Grey default boxes: use the palette"] },
      { scores: { readability: 4, distinctiveness: 4, polish: 4, feel: 4, completeness: 4 }, matchesArtDirection: true, issues: [] },
    ];
    let n = 0;
    const reviewer = new MockLanguageModelV4({
      doGenerate: async () => ({
        content: [{ type: "text", text: JSON.stringify(reviews[Math.min(n++, 1)]) }],
        finishReason: { unified: "stop", raw: undefined },
        usage: { inputTokens: { total: 1500, noCache: 1500, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 80, text: 80, reasoning: undefined } },
        warnings: [],
      }),
    });
    const { model } = scriptedModel([
      [call("c1", "checkpoint", { label: "a" }), finish("tool-calls")],
      [call("c2", "checkpoint", { label: "b" }), finish("tool-calls")],
      [...text("t", "Done."), finish("stop")],
    ]);
    const png = Buffer.from("png");
    const verify = async (): Promise<VerifyResult> => ({
      report: passing,
      typecheck: { ok: true, errors: [], durationMs: 1 },
      thumbnail: null,
      screenshots: { started: png, input: png },
      durationMs: 1,
    });
    use(model, { verify, helperModelFor: () => reviewer });
    await createRun("user_a", game.id, { kind: "prompt", text: "go" });
    await settled();
    expect(n).toBe(2);
    const first = toolResultFor(model.doStreamCalls[1]!.prompt, "checkpoint");
    expect(first).toContain("Visual review below the bar (distinctiveness 2/5, polish 2/5)");
    expect(first).toContain("Grey default boxes");
    const versions = await db().select().from(gameVersions).where(eq(gameVersions.gameId, game.id));
    expect(versions.map((v) => v.label)).toEqual(["b"]);
    const parts = await lastAssistant(game.id);
    expect(parts.filter((p) => p.type === "playtest").map((p) => (p.type === "playtest" ? p.review?.score : 0))).toEqual([5.6, 8]);
  });
});

describe("memory and context", () => {
  it("plans from the approved brief, stores memory and injects it next run", async () => {
    const game = await createGame("user_a");
    // Run 1: the agent proposes a brief.
    const first = scriptedModel([[call("b1", "propose_brief", { brief }), finish("tool-calls")]]);
    use(first.model);
    await createRun("user_a", game.id, { kind: "prompt", text: "a platformer about crystals" });
    await settled();

    // Run 2: approve -> plan part, build, remember.
    const second = scriptedModel([
      [call("w1", "write_file", { path: "src/game/player.ts", content: "/** The hopping player. */\nexport class Player {}\n" }), finish("tool-calls")],
      [call("r1", "remember", { preferences: ["Likes it bouncy"] }), finish("tool-calls")],
      [call("k1", "checkpoint", { label: "First hop" }), finish("tool-calls")],
      [...text("t", "Built."), finish("stop")],
    ]);
    let usage: RunUsage | null = null;
    use(second.model, { onUsage: (_id, u) => void (usage = u) });
    await createRun("user_a", game.id, { kind: "approve" });
    await settled();

    const parts = await lastAssistant(game.id);
    expect(parts[0]).toMatchObject({ type: "plan", source: "fallback", plan: { genre: "platformer", style: "low-poly-pastel" } });
    const memory = await loadMemory(game.id);
    expect(memory.plan?.genre).toBe("platformer");
    expect(memory.fileMap["src/game/player.ts"]).toMatchObject({ summary: "The hopping player.; exports Player", lines: 3 });
    expect(memory.notes.preferences).toEqual(["Likes it bouncy"]);
    expect(memory.notes.decisions[0]).toMatch(/^Approved brief: Crystal Hop/);
    expect(usage!.total.calls).toBe(4);

    // The system prompt is two cached blocks: core + game context with the playbook.
    const prompt = second.model.doStreamCalls[0]!.prompt;
    const system = prompt.filter((m) => m.role === "system");
    expect(system).toHaveLength(2);
    expect(system.every((m) => JSON.stringify(m.providerOptions).includes("ephemeral"))).toBe(true);
    expect(String(system[1]!.content)).toContain("Genre playbook: 3D platformer");
    expect(String(system[1]!.content)).toContain("Art direction: Low-poly pastel");
    // The growing conversation gets a breakpoint on its last message each step.
    const step2 = second.model.doStreamCalls[1]!.prompt;
    expect(JSON.stringify(step2.at(-1)!.providerOptions)).toContain("ephemeral");
    expect(step2.slice(2, -1).every((m) => !m.providerOptions)).toBe(true);
    expect(JSON.stringify(step2).match(/ephemeral/g)).toHaveLength(3);

    // Run 3: memory (file map, preferences) shows up in the context.
    const third = scriptedModel([[...text("t", "Ok."), finish("stop")]]);
    use(third.model);
    await createRun("user_a", game.id, { kind: "prompt", text: "make it bluer" });
    await settled();
    const ctx = String(third.model.doStreamCalls[0]!.prompt.filter((m) => m.role === "system")[1]!.content);
    expect(ctx).toContain("src/game/player.ts (3 lines): The hopping player.; exports Player");
    expect(ctx).toContain("- Likes it bouncy");
    expect(ctx).toContain("v1 is live");
  });

  it("says the same file is unchanged instead of resending it", async () => {
    const game = await createGame("user_a");
    sandbox.files.set("src/game/world.ts", "export const world = 1;\n".repeat(50));
    const { model } = scriptedModel([
      [call("r1", "read_file", { path: "src/game/world.ts" }), finish("tool-calls")],
      [call("r2", "read_file", { path: "src/game/world.ts" }), finish("tool-calls")],
      [call("r3", "read_file", { path: "src/game/world.ts", from: 2, to: 3 }), finish("tool-calls")],
      [...text("t", "Read."), finish("stop")],
    ]);
    use(model);
    await createRun("user_a", game.id, { kind: "prompt", text: "look" });
    await settled();
    const results = toolResultFor(model.doStreamCalls[3]!.prompt, "read_file");
    expect(results).toContain("unchanged");
    expect(results).toContain("2| export const world = 1;");
  });

  it("tells a model that keeps re-reading to stop, and stops a run that never writes", async () => {
    const game = await createGame("user_a");
    sandbox.files.set("src/game/world.ts", "export const world = 1;\n");
    const reread = [call("r", "read_file", { path: "src/game/world.ts" }), finish("tool-calls")];
    const { model, calls } = scriptedModel(Array.from({ length: 30 }, () => reread));
    use(model);
    await createRun("user_a", game.id, { kind: "prompt", text: "look" });
    await settled();
    expect(calls()).toBe(18);
    expect(toolResultFor(model.doStreamCalls[3]!.prompt, "read_file")).toContain("Stop re-reading");
    expect((await lastAssistant(game.id)).at(-1)).toMatchObject({ type: "notice", text: expect.stringMatching(/going in circles/) });
  });

  it("continues after a step is cut off at the output limit", async () => {
    const game = await createGame("user_a");
    const { model, calls } = scriptedModel([
      [...text("t", "Planning the whole game in my head..."), { type: "finish", finishReason: { unified: "length", raw: "length" }, usage: { inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 24000, text: 24000, reasoning: undefined } } }],
      [call("w", "write_file", { path: "src/main.ts", content: "start()" }), finish("tool-calls")],
      [...text("t2", "Done."), finish("stop")],
    ]);
    use(model);
    await createRun("user_a", game.id, { kind: "prompt", text: "build" });
    await settled();
    expect(calls()).toBe(3);
    expect(JSON.stringify(model.doStreamCalls[1]!.prompt.at(-1))).toContain("cut off at the output limit");
    expect(sandbox.files.get("src/main.ts")).toBe("start()");
  });

  it("stops after repeated failing edits instead of looping", async () => {
    const game = await createGame("user_a");
    const bad = [call("e", "edit_file", { path: "src/main.ts", edits: [{ find: "nope", replace: "x" }] }), finish("tool-calls")];
    const { model, calls } = scriptedModel(Array.from({ length: 12 }, () => bad));
    use(model);
    const { runId } = await createRun("user_a", game.id, { kind: "prompt", text: "edit" });
    await settled();
    expect(calls()).toBe(6);
    const parts = await lastAssistant(game.id);
    expect(parts.at(-1)).toMatchObject({ type: "notice", text: expect.stringMatching(/going in circles/) });
    const [run] = await db().select().from(agentRuns).where(eq(agentRuns.id, runId));
    expect(run.status).toBe("settled");
  });

  it("refuses locked and protected paths", async () => {
    const game = await createGame("user_a");
    const { model } = scriptedModel([
      [call("w", "write_file", { path: "../escape.ts", content: "x" }), finish("tool-calls")],
      [call("w2", "write_file", { path: "node_modules/three/index.js", content: "x" }), finish("tool-calls")],
      [call("w3", "write_file", { path: "./package.json", content: "{}" }), finish("tool-calls")],
      [...text("t", "Ok."), finish("stop")],
    ]);
    use(model);
    await createRun("user_a", game.id, { kind: "prompt", text: "x" });
    await settled();
    const parts = await lastAssistant(game.id);
    expect(parts.filter((p) => p.type === "tool").map((p) => (p.type === "tool" ? p.state : ""))).toEqual(["error", "error", "error"]);
    expect(sandbox.files.get("package.json")).toBe("{}");
    expect([...sandbox.files.keys()]).not.toContain("../escape.ts");
  });
});
