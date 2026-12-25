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
import { agentRuns, gameVersions, games } from "@/lib/db/schema";
import { MemoryBus } from "@/lib/server/agent/bus";
import { setAgentRuntimeForTests } from "@/lib/server/agent/queue";
import { executeRun } from "@/lib/server/agent/runner";
import { createRun, STALE_MS, sweepStaleRuns } from "@/lib/server/agent/service";
import { startRun } from "@/lib/server/billing/runs";
import { getWallet } from "@/lib/server/billing/wallet";
import { GameNotFoundError } from "@/lib/server/games/access";
import { GameBusyError, withGameLock } from "@/lib/server/games/lock";
import { setSandboxClientForTests, writeGameFile } from "@/lib/server/sandbox/service";

import { call, fakeSandbox, finish, scriptedModel, text } from "./support/agent";
import { createGame, createUser, ledgerMatchesWallet } from "./support/factories";

const MODEL = "anthropic/claude-sonnet-5-5";
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let sandbox: ReturnType<typeof fakeSandbox>;

beforeEach(() => {
  sandbox = fakeSandbox();
  setSandboxClientForTests(sandbox.client);
});

afterEach(() => {
  setAgentRuntimeForTests(null);
  setSandboxClientForTests(null);
});

async function setup() {
  await createUser("user_a");
  const game = await createGame("user_a");
  await getWallet("user_a");
  return game;
}

function gate() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { open, opened };
}

describe("counterexamples from the formal models", () => {
  it("a run can't start while a restore or publish holds the game, it waits for it", async () => {
    const game = await setup();
    const release = gate();
    let lockHeld = false;
    const locked = withGameLock("user_a", game.id, async () => {
      lockHeld = true;
      await release.opened;
    });
    await expect.poll(() => lockHeld).toBe(true);

    let started = false;
    const starting = startRun({ userId: "user_a", gameId: game.id, modelId: MODEL }).then((result) => {
      started = true;
      return result;
    });
    await pause(300);
    expect(started).toBe(false);

    release.open();
    await locked;
    const { run } = await starting;
    expect(run.status).toBe("running");
  });

  it("AgentRuns DeleteCancelsRuns: a run can't be inserted for a game deleted after the access check", async () => {
    const game = await setup();
    const release = gate();
    let lockHeld = false;
    const deleting = db().transaction(async (tx) => {
      await tx.select().from(games).where(eq(games.id, game.id)).for("update");
      lockHeld = true;
      await release.opened;
      await tx.update(games).set({ deletedAt: new Date() }).where(eq(games.id, game.id));
    });
    await expect.poll(() => lockHeld).toBe(true);
    const starting = startRun({ userId: "user_a", gameId: game.id, modelId: MODEL }).catch((error: unknown) => error);
    await pause(150);
    release.open();
    await deleting;
    expect(await starting).toBeInstanceOf(GameNotFoundError);
    expect(await db().select().from(agentRuns).where(eq(agentRuns.gameId, game.id))).toHaveLength(0);
    expect(await ledgerMatchesWallet("user_a")).toBe(true);
  });

  it("GameEdits LockedOperationsIsolated: an editor write waits for a restore or publish and is refused once a run is live", async () => {
    const game = await setup();
    await sandbox.client.start(game.id);
    const release = gate();
    let lockHeld = false;
    const locked = withGameLock("user_a", game.id, async () => {
      lockHeld = true;
      await release.opened;
    });
    await expect.poll(() => lockHeld).toBe(true);

    let written = false;
    const writing = writeGameFile("user_a", game.id, "src/main.ts", new TextEncoder().encode("edited()")).then(() => {
      written = true;
    });
    await pause(300);
    expect(written).toBe(false);
    expect(sandbox.files.get("src/main.ts")).toBe("start()");
    release.open();
    await locked;
    await writing;
    expect(sandbox.files.get("src/main.ts")).toBe("edited()");

    await startRun({ userId: "user_a", gameId: game.id, modelId: MODEL });
    await expect(writeGameFile("user_a", game.id, "src/main.ts", new TextEncoder().encode("late()"))).rejects.toBeInstanceOf(GameBusyError);
    expect(sandbox.files.get("src/main.ts")).toBe("edited()");
  });

  it("AgentRuns NoSaveByStoppedRun: a run the stale sweep already failed stops and never saves a version", async () => {
    const game = await setup();
    const bus = new MemoryBus();
    const { model } = scriptedModel(
      [
        [...text("t1", "On it."), call("c1", "write_file", { path: "src/main.ts", content: "a" }), finish("tool-calls", 1000, 100)],
        [call("c2", "checkpoint", { label: "First playable" }), finish("tool-calls", 1000, 50)],
        [...text("t2", "Done."), finish("stop", 1000, 40)],
      ],
      { delayMs: 150 },
    );
    const running: Promise<unknown>[] = [];
    setAgentRuntimeForTests({
      bus,
      inline: (runId) => {
        const p = executeRun(runId, { bus, modelFor: () => model, sandbox: () => sandbox.client, heartbeatMs: 40, playtest: null, cancelPollMs: 10_000 });
        running.push(p);
        return p;
      },
    });

    const { runId } = await createRun("user_a", game.id, { kind: "prompt", text: "A tiny platformer" });
    await pause(200);
    expect(await sweepStaleRuns({ gameId: game.id }, db(), new Date(Date.now() + STALE_MS + 60_000))).toBe(1);
    await Promise.all(running);

    const [run] = await db().select().from(agentRuns).where(eq(agentRuns.id, runId));
    expect(run.status).toBe("failed");
    expect(await db().select().from(gameVersions).where(eq(gameVersions.gameId, game.id))).toHaveLength(0);
    expect(sandbox.snapshots).toEqual([]);
    expect(await ledgerMatchesWallet("user_a")).toBe(true);
  });

  it("GameEdits HistoryIntact: a run whose heartbeat looks stale can't number or snapshot a version while a restore holds the game", async () => {
    const game = await setup();
    const bus = new MemoryBus();
    const { model } = scriptedModel(
      [
        [call("c1", "write_file", { path: "src/main.ts", content: "a" }), finish("tool-calls", 1000, 100)],
        [call("c2", "checkpoint", { label: "First playable" }), finish("tool-calls", 1000, 50)],
        [...text("t2", "Done."), finish("stop", 1000, 40)],
      ],
      { delayMs: 100 },
    );
    const running: Promise<unknown>[] = [];
    setAgentRuntimeForTests({
      bus,
      inline: (runId) => {
        const p = executeRun(runId, { bus, modelFor: () => model, sandbox: () => sandbox.client, heartbeatMs: 60_000, playtest: null });
        running.push(p);
        return p;
      },
    });
    const { runId } = await createRun("user_a", game.id, { kind: "prompt", text: "A tiny platformer" });
    await db().update(agentRuns).set({ heartbeatAt: new Date(Date.now() - STALE_MS - 60_000) }).where(eq(agentRuns.id, runId));

    const release = gate();
    let lockHeld = false;
    const locked = withGameLock("user_a", game.id, async () => {
      lockHeld = true;
      await release.opened;
    });
    await expect.poll(() => lockHeld).toBe(true);
    await pause(1200);
    expect(sandbox.snapshots).toEqual([]);
    release.open();
    await locked;
    await Promise.all(running);
    expect(sandbox.snapshots).toEqual(["v1"]);
    const versions = await db().select().from(gameVersions).where(eq(gameVersions.gameId, game.id));
    expect(versions.map((v) => v.number)).toEqual([1]);
  });
});
