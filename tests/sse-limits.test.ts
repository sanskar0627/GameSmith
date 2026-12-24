import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const clerk = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("@clerk/nextjs/server", () => ({
  auth: async () => ({ userId: clerk.userId, orgId: null, redirectToSignIn: () => {} }),
  currentUser: async () => null,
}));

import { GET as eventsRoute } from "@/app/api/games/[gameId]/runs/[runId]/events/route";
import { db } from "@/lib/db";
import { agentRuns } from "@/lib/db/schema";
import { MemoryBus } from "@/lib/server/agent/bus";
import { setAgentRuntimeForTests } from "@/lib/server/agent/queue";

import { createGame, createUser } from "./support/factories";

/**
 * Each live event stream holds its own Redis connection (XREAD BLOCK), so
 * one account can't keep an unbounded number open.
 */

beforeEach(() => setAgentRuntimeForTests({ bus: new MemoryBus(), inline: async () => {} }));
afterEach(() => {
  setAgentRuntimeForTests(null);
  clerk.userId = null;
});

async function runningRun(owner: string) {
  const game = await createGame(owner);
  const [run] = await db()
    .insert(agentRuns)
    .values({ gameId: game.id, userId: owner, modelId: "anthropic/claude-sonnet-5-5", provider: "anthropic", billingMode: "byok" })
    .returning();
  return { gameId: game.id, runId: run.id };
}

describe("run event streams", () => {
  it("allow a few per user, refuse more, and free a slot when one closes", async () => {
    await createUser("user_a");
    await createUser("user_b");
    const a = await runningRun("user_a");
    const b = await runningRun("user_b");
    const open = (ids: { gameId: string; runId: string }, signal?: AbortSignal) =>
      eventsRoute(new Request("http://x", { signal }), { params: Promise.resolve(ids) });

    clerk.userId = "user_a";
    const aborts = Array.from({ length: 6 }, () => new AbortController());
    const streams = await Promise.all(aborts.map((c) => open(a, c.signal)));
    expect(streams.map((s) => s.status)).toEqual([200, 200, 200, 200, 200, 200]);
    const refused = await open(a);
    expect(refused.status).toBe(429);
    expect(refused.headers.get("retry-after")).toBe("10");

    // Another user is unaffected.
    clerk.userId = "user_b";
    const other = new AbortController();
    expect((await open(b, other.signal)).status).toBe(200);

    // Closing a stream (tab closed) frees its slot.
    clerk.userId = "user_a";
    await streams[0].body!.cancel();
    const again = new AbortController();
    expect((await open(a, again.signal)).status).toBe(200);

    for (const c of [...aborts, other, again]) c.abort();
    await Promise.all(streams.slice(1).map((s) => s.body!.cancel().catch(() => {})));
  });
});
