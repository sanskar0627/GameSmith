import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { db, gameLockConnections, type Executor } from "@/lib/db";
import { GameBusyError, withGameLock } from "@/lib/server/games/lock";

import { createGame, createUser } from "./support/factories";

/**
 * withGameLock keeps a transaction open while the sandbox builds or restores
 * (minutes). Those transactions must never take the main pool's connections,
 * and only a few may be open at once.
 */

const pid = async (executor: Executor) => Number(((await executor.execute(sql`select pg_backend_pid() as pid`)) as unknown as { pid: number }[])[0].pid);

describe("game locks", () => {
  it("run on their own pool, cap how many are open, and free the slot afterwards", async () => {
    expect(gameLockConnections()).toBe(3);
    await createUser("user_a");
    const games = await Promise.all([1, 2, 3, 4].map(() => createGame("user_a")));

    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const lockPids: number[] = [];
    const held = games.slice(0, 3).map((g) =>
      withGameLock("user_a", g.id, async (tx) => {
        lockPids.push(await pid(tx));
        await gate;
        return g.id;
      }),
    );
    await expect.poll(() => lockPids.length).toBe(3);

    // A fourth whole-workspace operation is refused at once, not queued.
    await expect(withGameLock("user_a", games[3].id, async () => "x")).rejects.toBeInstanceOf(GameBusyError);

    // The main pool still has every one of its connections, none shared with the locks.
    const mainPids = await Promise.all(Array.from({ length: 10 }, () => db().transaction(async (tx) => {
      const p = await pid(tx);
      await new Promise((r) => setTimeout(r, 50));
      return p;
    })));
    expect(new Set(mainPids).size).toBe(10);
    expect(mainPids.some((p) => lockPids.includes(p))).toBe(false);

    release();
    expect(await Promise.all(held)).toEqual(games.slice(0, 3).map((g) => g.id));
    expect(await withGameLock("user_a", games[3].id, async () => "done")).toBe("done");
  });

  it("frees its slot when the operation throws", async () => {
    await createUser("user_a");
    const game = await createGame("user_a");
    for (let i = 0; i < 5; i++) {
      await expect(withGameLock("user_a", game.id, async () => Promise.reject(new Error("build failed")))).rejects.toThrow("build failed");
    }
    expect(await withGameLock("user_a", game.id, async () => "ok")).toBe("ok");
  });
});
