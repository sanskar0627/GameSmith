import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const clerk = vi.hoisted(() => {
  process.env.PLATFORM_ANTHROPIC_API_KEY = "sk-platform-test";
  return { userId: null as string | null };
});
vi.mock("@clerk/nextjs/server", () => ({
  auth: async () => ({
    userId: clerk.userId,
    orgId: null,
    redirectToSignIn: () => {
      throw new Error("REDIRECT_TO_SIGN_IN");
    },
  }),
  currentUser: async () => null,
}));
vi.mock("next/cache", () => ({ refresh: () => {}, revalidatePath: () => {} }));

import { db } from "@/lib/db";
import { agentRuns, gameVersions, games, wallets } from "@/lib/db/schema";
import { MemoryBus } from "@/lib/server/agent/bus";
import { setAgentRuntimeForTests } from "@/lib/server/agent/queue";
import { createRun, RunInProgressError } from "@/lib/server/agent/service";
import { finishRun } from "@/lib/server/billing/runs";
import {
  getWallet,
  InsufficientSparksError,
} from "@/lib/server/billing/wallet";
import {
  createGameAction,
  deleteGameAction,
  renameGameAction,
  restoreGameAction,
} from "@/lib/server/games/actions";
import { GameBusyError } from "@/lib/server/games/lock";
import { publishGame } from "@/lib/server/games/publish";
import {
  LocalDiskStorage,
  setBuildStorageForTests,
} from "@/lib/server/games/storage";
import { restoreVersion, saveVersion } from "@/lib/server/games/versions";
import {
  MemoryRateLimitStore,
  RateLimiter,
  setRateLimitStoreForTests,
} from "@/lib/server/rate-limit";
import { SandboxClient } from "@/lib/server/sandbox/client";
import { setSandboxClientForTests } from "@/lib/server/sandbox/service";
import { modelOrDefault } from "@/lib/ai/models";

import { fakeManager, type FakeManager } from "./support/fake-manager";
import {
  createGame,
  createUser,
  ledgerMatchesWallet,
} from "./support/factories";

let manager: FakeManager;
let bus: MemoryBus;
const dispatched: string[] = [];

beforeEach(async () => {
  manager = fakeManager();
  setSandboxClientForTests(
    new SandboxClient("http://manager:4100", "token", manager.fetchImpl),
  );
  setRateLimitStoreForTests(new MemoryRateLimitStore());
  bus = new MemoryBus();
  setAgentRuntimeForTests({
    bus,
    inline: async (runId) => void dispatched.push(runId),
  });
  const { mkdtempSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  setBuildStorageForTests(
    new LocalDiskStorage(mkdtempSync(join(tmpdir(), "gs-conc-"))),
  );
  await createUser("con_a");
  await getWallet("con_a");
  clerk.userId = "con_a";
});

afterEach(() => {
  setSandboxClientForTests(null);
  setAgentRuntimeForTests(null);
  setBuildStorageForTests(null);
  clerk.userId = null;
});

async function settled(tasks: (() => Promise<unknown>)[]) {
  return Promise.allSettled(tasks.map((t) => t()));
}

async function runningRuns(gameId?: string) {
  return db()
    .select()
    .from(agentRuns)
    .where(
      and(
        eq(agentRuns.status, "running"),
        gameId ? eq(agentRuns.gameId, gameId) : undefined,
      ),
    );
}

async function walletOf(userId: string) {
  const [w] = await db()
    .select()
    .from(wallets)
    .where(eq(wallets.userId, userId));
  return w!;
}

describe("concurrent run creation", () => {
  it("12 parallel prompts on one game start exactly one run, the rest get 409", async () => {
    const game = await createGame("con_a");
    const results = await settled(
      Array.from(
        { length: 12 },
        (_, i) => () =>
          createRun("con_a", game.id, { kind: "prompt", text: `go ${i}` }),
      ),
    );
    const ok = results.filter((r) => r.status === "fulfilled");
    expect(ok).toHaveLength(1);
    for (const r of results)
      if (r.status === "rejected")
        expect(r.reason).toBeInstanceOf(RunInProgressError);
    expect(await runningRuns(game.id)).toHaveLength(1);
    expect(await ledgerMatchesWallet("con_a")).toBe(true);
    const w = await walletOf("con_a");
    expect(w.granted).toBeGreaterThanOrEqual(0);
    expect(w.purchased).toBeGreaterThanOrEqual(0);
  });

  it("parallel runs across games never overdraw a small wallet", async () => {
    await db()
      .update(wallets)
      .set({ granted: 130, purchased: 0 })
      .where(eq(wallets.userId, "con_a"));
    const gameIds = await Promise.all(
      Array.from({ length: 8 }, () => createGame("con_a").then((g) => g.id)),
    );
    const results = await settled(
      gameIds.map(
        (id) => () => createRun("con_a", id, { kind: "prompt", text: "build" }),
      ),
    );
    const w = await walletOf("con_a");
    expect(w.granted).toBeGreaterThanOrEqual(0);
    const started = results.filter((r) => r.status === "fulfilled").length;
    expect(started).toBeGreaterThanOrEqual(1);
    for (const r of results)
      if (r.status === "rejected")
        expect(r.reason).toBeInstanceOf(InsufficientSparksError);
    const held = (await runningRuns()).reduce(
      (n, r) => n + r.reservedGranted + r.reservedPurchased,
      0,
    );
    expect(held + w.granted + w.purchased).toBe(130);
  });

  it("finishing the same run twice in parallel settles it once", async () => {
    const game = await createGame("con_a");
    const { runId } = await createRun("con_a", game.id, {
      kind: "prompt",
      text: "go",
    });
    const spec = modelOrDefault(null);
    const before = await walletOf("con_a");
    await settled(
      Array.from(
        { length: 6 },
        (_, i) => () =>
          finishRun({
            runId,
            spec,
            usage: { inputTokens: 1000 * (i + 1), outputTokens: 100 },
            outcome: i % 2 ? "settled" : "canceled",
          }),
      ),
    );
    const [run] = await db()
      .select()
      .from(agentRuns)
      .where(eq(agentRuns.id, runId));
    expect(run!.status).not.toBe("running");
    expect(await ledgerMatchesWallet("con_a")).toBe(true);
    const after = await walletOf("con_a");
    expect(after.granted + after.purchased).toBeLessThanOrEqual(
      before.granted +
        before.purchased +
        run!.reservedGranted +
        run!.reservedPurchased,
    );
  });
});

describe("game lock serializes version changes", () => {
  async function gameWithVersion() {
    const game = await createGame("con_a");
    manager.state.running = true;
    await saveVersion("con_a", game.id, "first");
    return game;
  }

  it("parallel manual saves and restores never lose or duplicate version numbers", async () => {
    const game = await gameWithVersion();
    let n = 0;
    const tasks = Array.from({ length: 10 }, (_, i) => async () => {
      manager.state.files.set(`src/f${i}.ts`, `v${n++}`);
      return i % 3 === 0
        ? restoreVersion("con_a", game.id, 1)
        : saveVersion("con_a", game.id, `save ${i}`);
    });
    const results = await settled(tasks);
    for (const r of results)
      if (r.status === "rejected")
        expect(String((r.reason as Error).message)).toMatch(
          /Nothing changed|Lots of games|busy|working/i,
        );
    const rows = await db()
      .select()
      .from(gameVersions)
      .where(eq(gameVersions.gameId, game.id));
    const numbers = rows.map((r) => r.number).sort((a, b) => a - b);
    expect(numbers).toEqual(
      Array.from({ length: numbers.length }, (_, i) => i + 1),
    );
    const [g] = await db().select().from(games).where(eq(games.id, game.id));
    expect(g!.currentVersion).toBe(numbers.at(-1));
  });

  it("a run cannot start while a restore holds the game", async () => {
    const game = await gameWithVersion();
    manager.state.files.set("src/new.ts", "x");
    let release!: () => void;
    let entered!: () => void;
    const inside = new Promise<void>((r) => (entered = r));
    manager.state.gate = new Promise<void>((r) => (release = r));
    manager.state.onStart = () => entered();
    const restoring = restoreVersion("con_a", game.id, 1);
    await inside;
    const starting = createRun("con_a", game.id, {
      kind: "prompt",
      text: "make it red",
    }).then(
      (v) => ({ ok: true as const, v, at: Date.now() }),
      (e: unknown) => ({ ok: false as const, e, at: Date.now() }),
    );
    await new Promise((r) => setTimeout(r, 300));
    const runsDuringRestore = await runningRuns(game.id);
    const releasedAt = Date.now();
    release();
    manager.state.gate = null;
    await restoring;
    const outcome = await starting;
    expect(runsDuringRestore).toHaveLength(0);
    if (outcome.ok) expect(outcome.at).toBeGreaterThanOrEqual(releasedAt);
    else expect(outcome.e).toBeInstanceOf(GameBusyError);
  });

  it("publish and a parallel restore both finish consistently", async () => {
    const game = await gameWithVersion();
    const results = await settled([
      () => publishGame("con_a", game.id),
      () => restoreVersion("con_a", game.id, 1),
      () => publishGame("con_a", game.id),
    ]);
    for (const r of results)
      if (r.status === "rejected")
        expect(r.reason).toBeInstanceOf(GameBusyError);
    const [g] = await db().select().from(games).where(eq(games.id, game.id));
    expect(g!.deletedAt).toBeNull();
  });
});

describe("double submits of server actions", () => {
  it("rename, delete and restore in parallel leave one consistent row", async () => {
    const game = await createGame("con_a", { title: "Start" });
    const results = await settled([
      () => renameGameAction(game.id, "One"),
      () => renameGameAction(game.id, "Two"),
      () => deleteGameAction(game.id),
      () => deleteGameAction(game.id),
      () => restoreGameAction(game.id),
    ]);
    expect(results.every((r) => r.status === "fulfilled")).toBe(true);
    const rows = await db().select().from(games).where(eq(games.id, game.id));
    expect(rows).toHaveLength(1);
    expect(["Start", "One", "Two"]).toContain(rows[0]!.title);
  });

  it("double-clicking create makes at most the games asked for, each with a valid wallet", async () => {
    const results = await settled([
      () => createGameAction("A racer"),
      () => createGameAction("A racer"),
    ]);
    expect(
      results.every(
        (r) => r.status === "fulfilled" && (r.value as { ok: boolean }).ok,
      ),
    ).toBe(true);
    expect(await ledgerMatchesWallet("con_a")).toBe(true);
  });

  it("deleting a game while a run starts leaves no live, uncanceled run on a deleted game", async () => {
    for (let round = 0; round < 15; round++) {
      const game = await createGame("con_a");
      await settled([
        () => createRun("con_a", game.id, { kind: "prompt", text: "go" }),
        () => deleteGameAction(game.id),
      ]);
      const [g] = await db().select().from(games).where(eq(games.id, game.id));
      if (g!.deletedAt) {
        for (const run of await runningRuns(game.id))
          expect(await bus.isCanceled(run.id)).toBe(true);
      }
      for (const run of await runningRuns(game.id))
        await finishRun({
          runId: run.id,
          spec: modelOrDefault(null),
          usage: { inputTokens: 0, outputTokens: 0 },
          outcome: "canceled",
        });
      expect(await ledgerMatchesWallet("con_a")).toBe(true);
    }
  });
});

describe("rate limiter boundaries", () => {
  it("a burst of N + k parallel hits lets exactly N through (memory)", async () => {
    for (const limit of [1, 5, 30]) {
      const limiter = new RateLimiter({
        name: `burst-${limit}`,
        limit,
        windowMs: 60_000,
        store: new MemoryRateLimitStore(),
      });
      const results = await Promise.all(
        Array.from({ length: limit + 17 }, () => limiter.take("u")),
      );
      expect(results.filter(Boolean)).toHaveLength(limit);
    }
  });

  it("the window slides: hits expire exactly after windowMs", async () => {
    let now = 1_000_000;
    const store = new MemoryRateLimitStore(() => now);
    const limiter = new RateLimiter({
      name: "slide",
      limit: 3,
      windowMs: 1000,
      store,
    });
    expect(await Promise.all([1, 2, 3].map(() => limiter.take("u")))).toEqual([
      true,
      true,
      true,
    ]);
    const blocked = await limiter.check("u");
    expect(blocked).toMatchObject({ ok: false, retryAfterMs: 1000 });
    now += 999;
    expect(await limiter.take("u")).toBe(false);
    now += 1;
    expect(await limiter.take("u")).toBe(true);
    expect(await limiter.take("v")).toBe(true);
  });
});
