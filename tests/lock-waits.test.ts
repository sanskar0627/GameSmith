import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.PLATFORM_ANTHROPIC_API_KEY = "sk-platform-test";
  process.env.GAME_LOCK_WAIT_MS = "300";
});

vi.mock("@clerk/nextjs/server", () => ({
  auth: async () => ({ userId: null, orgId: null, redirectToSignIn: () => {} }),
  currentUser: async () => null,
}));

import { db } from "@/lib/db";
import { games as games_ } from "@/lib/db/schema";
import { runErrorResponse } from "@/lib/server/agent/http";
import { startRun } from "@/lib/server/billing/runs";
import { getWallet } from "@/lib/server/billing/wallet";
import { GameBusyError, withGameEditLock, withGameLock } from "@/lib/server/games/lock";
import { sandboxErrorResponse } from "@/lib/server/sandbox/http";

import { createGame, createUser } from "./support/factories";

async function holdingGame(userId: string, gameId: string) {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let locked!: () => void;
  const ready = new Promise<void>((r) => (locked = r));
  const held = withGameLock(userId, gameId, async () => {
    locked();
    await gate;
  });
  await ready;
  return { release, held };
}

describe("waiting on a game another operation holds", () => {
  it("an editor write gives up quickly with a busy error instead of holding a pool connection for the whole publish", async () => {
    await createUser("user_a");
    const game = await createGame("user_a");
    const { release, held } = await holdingGame("user_a", game.id);
    const started = Date.now();
    const error = await withGameEditLock("user_a", game.id, async () => "wrote").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GameBusyError);
    expect(Date.now() - started).toBeLessThan(3_000);
    const response = sandboxErrorResponse(error);
    expect(response.status).toBe(409);
    expect(((await response.json()) as { code: string }).code).toBe("locked");
    release();
    await held;
    expect(await withGameEditLock("user_a", game.id, async () => "wrote")).toBe("wrote");
  });

  it("starting a run while a restore or publish holds the game answers 409 quickly", async () => {
    await createUser("user_a");
    await getWallet("user_a");
    const game = await createGame("user_a");
    const { release, held } = await holdingGame("user_a", game.id);
    const started = Date.now();
    const error = await startRun({ userId: "user_a", gameId: game.id, modelId: "anthropic/claude-sonnet-5-5" }).then(
      () => null,
      (e: unknown) => e,
    );
    expect(Date.now() - started).toBeLessThan(3_000);
    expect(error).toBeInstanceOf(GameBusyError);
    const response = runErrorResponse(error);
    expect(response.status).toBe(409);
    expect(((await response.json()) as { code: string }).code).toBe("locked");
    release();
    await held;
  });

  it("the wait limit does not leak into the rest of the transaction", async () => {
    await createUser("user_a");
    const game = await createGame("user_a");
    const setting = await withGameEditLock("user_a", game.id, async (tx) => {
      const rows = (await tx.execute("show lock_timeout" as never)) as unknown as { lock_timeout: string }[];
      return rows[0]!.lock_timeout;
    });
    expect(setting).toBe("0");
  });
});

describe("editor write slots", () => {
  it("cap how many editor writes hold a database connection at once, so a hung sandbox manager can't drain the pool", async () => {
    await createUser("user_a");
    const games = await Promise.all([1, 2, 3, 4, 5, 6].map(() => createGame("user_a")));
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let entered = 0;
    const held = games.slice(0, 5).map((g) =>
      withGameEditLock("user_a", g.id, async () => {
        entered++;
        await gate;
      }),
    );
    await expect.poll(() => entered).toBe(5);
    const error = await withGameEditLock("user_a", games[5]!.id, async () => "x").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GameBusyError);
    expect((error as GameBusyError).code).toBe("locked");
    expect(await db().select({ id: games_.id }).from(games_).limit(1)).toHaveLength(1);
    const waiting = withGameEditLock("user_a", games[5]!.id, async () => "waited");
    await new Promise((r) => setTimeout(r, 50));
    release();
    await Promise.all(held);
    expect(await waiting).toBe("waited");
  });

  it("free their slot when the write throws", async () => {
    await createUser("user_a");
    const game = await createGame("user_a");
    for (let i = 0; i < 6; i++) {
      await expect(withGameEditLock("user_a", game.id, async () => Promise.reject(new Error("manager gone")))).rejects.toThrow("manager gone");
    }
    expect(await withGameEditLock("user_a", game.id, async () => "ok")).toBe("ok");
  });
});
