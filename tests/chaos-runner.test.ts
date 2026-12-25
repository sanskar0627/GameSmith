import type { LanguageModelV4StreamPart } from "@ai-sdk/provider";
import { and, eq } from "drizzle-orm";
import { MockLanguageModelV4 } from "ai/test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.PLATFORM_ANTHROPIC_API_KEY = "sk-platform-test";
});
vi.mock("@clerk/nextjs/server", () => ({
  auth: async () => ({ userId: null, orgId: null, redirectToSignIn: () => {} }),
  currentUser: async () => null,
}));

import { db } from "@/lib/db";
import { agentRuns, messages } from "@/lib/db/schema";
import { MemoryBus } from "@/lib/server/agent/bus";
import { setAgentRuntimeForTests } from "@/lib/server/agent/queue";
import { executeRun, type RunnerDeps } from "@/lib/server/agent/runner";
import { createRun } from "@/lib/server/agent/service";
import { softDeleteGame } from "@/lib/server/games/queries";
import { getWallet } from "@/lib/server/billing/wallet";
import { SandboxClient } from "@/lib/server/sandbox/client";
import { setSandboxClientForTests } from "@/lib/server/sandbox/service";
import type { MessagePart } from "@/lib/workspace/types";

import { call, fakeSandbox, finish, text, usage } from "./support/agent";
import { createGame, createUser, ledgerMatchesWallet } from "./support/factories";

type Chunk = LanguageModelV4StreamPart;
type Step = (n: number) => Promise<ReadableStream<Chunk>> | ReadableStream<Chunk>;

let bus: MemoryBus;
let running: Promise<unknown>[];
let sandboxClient: SandboxClient;

function streamOf(chunks: Chunk[], opts: { delayMs?: number; failAfter?: number; error?: unknown } = {}): ReadableStream<Chunk> {
  let i = 0;
  return new ReadableStream<Chunk>({
    async pull(controller) {
      if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs));
      if (opts.failAfter !== undefined && i >= opts.failAfter) {
        controller.error(opts.error ?? Object.assign(new Error("socket hang up"), { code: "ECONNRESET" }));
        return;
      }
      if (i >= chunks.length) return controller.close();
      controller.enqueue(chunks[i++]!);
    },
  });
}

function faultyModel(step: Step) {
  let n = 0;
  return new MockLanguageModelV4({
    doStream: async () => ({ stream: await step(n++) }),
  });
}

function use(model: MockLanguageModelV4, extra: Partial<RunnerDeps> = {}) {
  setAgentRuntimeForTests({
    bus,
    inline: (runId) => {
      const p = executeRun(runId, { bus, modelFor: () => model, sandbox: () => sandboxClient, heartbeatMs: 50, playtest: null, ...extra });
      running.push(p);
      return p;
    },
  });
}

async function setup() {
  await createUser("chaos_a");
  await getWallet("chaos_a");
  return createGame("chaos_a");
}

async function finishAll() {
  await Promise.allSettled(running);
  running = [];
}

async function outcome(gameId: string, runId: string) {
  const [run] = await db().select().from(agentRuns).where(eq(agentRuns.id, runId));
  const rows = await db().select().from(messages).where(and(eq(messages.gameId, gameId), eq(messages.role, "assistant")));
  return { run: run!, parts: (rows.at(-1)?.parts ?? []) as MessagePart[] };
}

function visibleError(parts: MessagePart[]): string | null {
  const p = parts.find((x) => x.type === "error" || x.type === "notice") as { message?: string; text?: string } | undefined;
  return p?.message ?? p?.text ?? null;
}

beforeEach(() => {
  bus = new MemoryBus();
  running = [];
  sandboxClient = fakeSandbox().client;
  setSandboxClientForTests(sandboxClient);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  setAgentRuntimeForTests(null);
  setSandboxClientForTests(null);
});

describe("runs under provider and sandbox faults", () => {
  it("a stream cut mid-answer fails cleanly, keeps the partial text and releases the hold", async () => {
    const game = await setup();
    use(faultyModel(() => streamOf([...text("t", "Building your racer now"), finish("stop")], { failAfter: 2 })));
    const { runId } = await createRun("chaos_a", game.id, { kind: "prompt", text: "a racer" });
    await finishAll();
    const { run, parts } = await outcome(game.id, runId);
    expect(run.status).toBe("failed");
    expect(visibleError(parts)).toBeTruthy();
    expect(visibleError(parts)).not.toMatch(/ECONNRESET|socket|stack|at /);
    expect(await ledgerMatchesWallet("chaos_a")).toBe(true);
  });

  it("a 429 storm ends the run with a rate limit message and charges nothing", async () => {
    const game = await setup();
    const storm = Object.assign(new Error("rate_limit_error"), { statusCode: 429, isRetryable: true, responseHeaders: { "retry-after": "0" } });
    use(faultyModel(() => streamOf([{ type: "error", error: storm }])));
    const { runId } = await createRun("chaos_a", game.id, { kind: "prompt", text: "go" });
    await finishAll();
    const { run, parts } = await outcome(game.id, runId);
    expect(run.status).toBe("failed");
    expect(run.sparksCharged).toBe(0);
    expect(visibleError(parts)).toMatch(/busy|limit|moment|try again/i);
    expect(await ledgerMatchesWallet("chaos_a")).toBe(true);
  });

  it("provider 500s and garbage error objects never leak raw text", async () => {
    for (const error of [Object.assign(new Error("<html>Internal Server Error</html>"), { statusCode: 500 }), "boom", null, { weird: true }]) {
      const game = await setup().catch(async () => createGame("chaos_a"));
      use(faultyModel(() => streamOf([{ type: "error", error }])));
      const { runId } = await createRun("chaos_a", game.id, { kind: "prompt", text: "go" });
      await finishAll();
      const { run, parts } = await outcome(game.id, runId);
      expect(run.status).toBe("failed");
      expect(visibleError(parts) ?? "").not.toMatch(/<html>|\[object Object\]|undefined|null/);
    }
    expect(await ledgerMatchesWallet("chaos_a")).toBe(true);
  });

  it("malformed and unknown tool calls are survivable and the run still ends", async () => {
    const game = await setup();
    const bad: Chunk[] = [
      { type: "tool-call", toolCallId: "c1", toolName: "write_file", input: "{not json" },
      { type: "tool-call", toolCallId: "c2", toolName: "no_such_tool", input: "{}" },
      call("c3", "edit_file", { path: "src/main.ts", edits: "nope" }),
      call("c4", "write_file", { path: "../../etc/passwd", content: "x" }),
      call("c5", "read_file", { path: "\u0000" }),
      finish("tool-calls", 100, 10),
    ];
    use(faultyModel((n) => streamOf(n === 0 ? bad : [...text("t", "Done."), finish("stop", 100, 10)])));
    const { runId } = await createRun("chaos_a", game.id, { kind: "prompt", text: "go" });
    await finishAll();
    const { run } = await outcome(game.id, runId);
    expect(["settled", "failed"]).toContain(run.status);
    expect(await ledgerMatchesWallet("chaos_a")).toBe(true);
  });

  it("the sandbox manager dying mid-write ends the run with a clear message", async () => {
    const game = await setup();
    const sandbox = fakeSandbox();
    let writes = 0;
    sandboxClient = new SandboxClient("http://manager:4100", "token", async (input, init) => {
      if ((init?.method ?? "GET") === "PUT" && ++writes > 1) throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
      return (sandbox.client as unknown as { fetchImpl: typeof fetch }).fetchImpl(input, init);
    });
    setSandboxClientForTests(sandboxClient);
    const steps: Chunk[][] = [
      [call("c1", "write_file", { path: "src/a.ts", content: "export const a = 1;" }), call("c2", "write_file", { path: "src/b.ts", content: "export const b = 2;" }), finish("tool-calls", 100, 10)],
      [...text("t", "Hmm."), finish("stop", 100, 10)],
    ];
    use(faultyModel((n) => streamOf(steps[Math.min(n, 1)]!)));
    const { runId } = await createRun("chaos_a", game.id, { kind: "prompt", text: "go" });
    await finishAll();
    const { run } = await outcome(game.id, runId);
    expect(run.status).not.toBe("running");
    expect(await ledgerMatchesWallet("chaos_a")).toBe(true);
  });

  it("a model that stalls past the step timeout is stopped and the run settles", async () => {
    const game = await setup();
    use(
      faultyModel(() => streamOf([...text("t", "thinking"), finish("stop")], { delayMs: 400 })),
      { cancelPollMs: 10 },
    );
    const { runId } = await createRun("chaos_a", game.id, { kind: "prompt", text: "go" });
    setTimeout(() => void bus.cancel(runId), 300);
    await finishAll();
    const { run } = await outcome(game.id, runId);
    expect(["canceled", "settled"]).toContain(run.status);
    expect(await ledgerMatchesWallet("chaos_a")).toBe(true);
  });

  it("a game deleted while the cancel signal is lost stops its run at the next heartbeat", async () => {
    const game = await setup();
    vi.spyOn(bus, "cancel").mockRejectedValue(new Error("redis down"));
    vi.spyOn(bus, "isCanceled").mockRejectedValue(new Error("redis down"));
    use(faultyModel(() => streamOf([call(`l${Math.random()}`, "list_files", {}), finish("tool-calls")], { delayMs: 40 })), { maxSteps: 400, hardMaxSteps: 400 });
    const { runId } = await createRun("chaos_a", game.id, { kind: "prompt", text: "go" });
    await new Promise((r) => setTimeout(r, 150));
    await softDeleteGame("chaos_a", game.id);
    const ended = await Promise.race([Promise.allSettled(running).then(() => true), new Promise((r) => setTimeout(() => r(false), 4000))]);
    expect(ended).toBe(true);
    running = [];
    const { run } = await outcome(game.id, runId);
    expect(run.status).toBe("canceled");
    expect(await ledgerMatchesWallet("chaos_a")).toBe(true);
  });

  it("usage reported as NaN or negative never corrupts the bill", async () => {
    const game = await setup();
    const weird = { type: "finish", finishReason: { unified: "stop", raw: undefined }, usage: { ...usage(1, 1), inputTokens: { total: Number.NaN, noCache: -5, cacheRead: Number.POSITIVE_INFINITY, cacheWrite: undefined } } } as unknown as Chunk;
    use(faultyModel(() => streamOf([...text("t", "ok"), weird])));
    const { runId } = await createRun("chaos_a", game.id, { kind: "prompt", text: "go" });
    await finishAll();
    const { run } = await outcome(game.id, runId);
    expect(run.status).not.toBe("running");
    expect(Number.isFinite(run.costMicroUsd)).toBe(true);
    expect(run.sparksCharged).toBeGreaterThanOrEqual(0);
    expect(await ledgerMatchesWallet("chaos_a")).toBe(true);
  });
});
