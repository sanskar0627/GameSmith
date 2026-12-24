import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const clerk = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("@clerk/nextjs/server", () => ({
  auth: async () => ({ userId: clerk.userId, orgId: null, redirectToSignIn: () => {} }),
  currentUser: async () => null,
}));
vi.mock("next/cache", () => ({ refresh: vi.fn(), revalidatePath: vi.fn() }));

import { GET as downloadRoute } from "@/app/api/games/[gameId]/download/route";
import { POST as publishRoute } from "@/app/api/games/[gameId]/publish/route";
import { POST as assetRoute } from "@/app/api/games/[gameId]/ship/assets/route";
import { GET as projectRoute } from "@/app/api/games/[gameId]/ship/project/[platform]/route";
import { POST as restoreRoute } from "@/app/api/games/[gameId]/versions/[version]/restore/route";
import { POST as saveRoute } from "@/app/api/games/[gameId]/versions/route";
import { duplicateGameAction } from "@/lib/server/games/actions";
import { MemoryRateLimitStore, setRateLimitStoreForTests } from "@/lib/server/rate-limit";

import { createGame, createUser } from "./support/factories";

/**
 * Every endpoint that runs a sandbox build, snapshots a workspace, decodes
 * images or copies files is rate limited per user. The limit is checked
 * before the work starts, so a flood never reaches the sandbox.
 */

beforeEach(() => setRateLimitStoreForTests(new MemoryRateLimitStore()));
afterEach(() => {
  setRateLimitStoreForTests(null);
  clerk.userId = null;
});

async function statuses(times: number, call: () => Promise<Response>) {
  const out: number[] = [];
  for (let i = 0; i < times; i++) out.push((await call()).status);
  return out;
}

describe("expensive endpoints", () => {
  it("answer 429 once the user's window is used up", async () => {
    await createUser("user_a");
    const game = await createGame("user_a");
    clerk.userId = "user_a";
    const ctx = { params: Promise.resolve({ gameId: game.id }) };
    const post = () => new Request("http://x", { method: "POST", body: "{}" });

    const cases: [string, number, () => Promise<Response>][] = [
      ["publish", 12, () => publishRoute(post(), ctx)],
      ["playable download", 10, () => downloadRoute(new Request("http://x/?kind=build"), ctx)],
      ["source download", 30, () => downloadRoute(new Request("http://x/"), ctx)],
      ["save version", 30, () => saveRoute(post(), ctx)],
      ["restore version", 20, () => restoreRoute(post(), { params: Promise.resolve({ gameId: game.id, version: "1" }) })],
      ["ship upload", 30, () => assetRoute(new Request("http://x", { method: "POST", body: new FormData() }), ctx)],
      ["ship project", 20, () => projectRoute(new Request("http://x"), { params: Promise.resolve({ gameId: game.id, platform: "android" }) })],
    ];
    for (const [name, limit, call] of cases) {
      const seen = await statuses(limit + 1, call);
      // Whatever the work answered (no sandbox here), it ran; the next call is refused.
      expect(seen.slice(0, limit).includes(429), name).toBe(false);
      expect(seen.at(-1), name).toBe(429);
    }
  });

  it("limit is per user", async () => {
    await createUser("user_a");
    await createUser("user_b");
    const a = await createGame("user_a");
    const b = await createGame("user_b");
    const post = () => new Request("http://x", { method: "POST" });
    clerk.userId = "user_a";
    await statuses(12, () => publishRoute(post(), { params: Promise.resolve({ gameId: a.id }) }));
    expect((await publishRoute(post(), { params: Promise.resolve({ gameId: a.id }) })).status).toBe(429);
    clerk.userId = "user_b";
    expect((await publishRoute(post(), { params: Promise.resolve({ gameId: b.id }) })).status).not.toBe(429);
  });

  it("duplicating games is limited too", async () => {
    await createUser("user_a");
    const game = await createGame("user_a");
    clerk.userId = "user_a";
    const results = [];
    for (let i = 0; i < 21; i++) results.push(await duplicateGameAction(game.id));
    expect(results.slice(0, 20).every((r) => r.ok || r.error !== "That's a lot in a short time. Give it a few minutes.")).toBe(true);
    expect(results.at(-1)).toEqual({ ok: false, error: "That's a lot in a short time. Give it a few minutes." });
  });
});
