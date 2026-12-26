import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.AGENT_QUEUE = "redis";
  process.env.REDIS_URL = "redis://:nopass@127.0.0.1:1";
});
vi.mock("@clerk/nextjs/server", () => ({
  auth: async () => ({ userId: null, orgId: null, redirectToSignIn: () => {} }),
  currentUser: async () => null,
}));

import { db } from "@/lib/db";
import { agentRuns } from "@/lib/db/schema";
import { runErrorResponse } from "@/lib/server/agent/http";
import { assertQueueReachable, closeAgentConnections, QueueUnavailableError } from "@/lib/server/agent/queue";
import { createRun } from "@/lib/server/agent/service";
import { agentReadiness, blockingOutage } from "@/lib/server/dependencies";
import { SandboxClient } from "@/lib/server/sandbox/client";
import { setSandboxClientForTests } from "@/lib/server/sandbox/service";

import { createGame, createUser } from "./support/factories";

afterAll(async () => {
  setSandboxClientForTests(null);
  await closeAgentConnections();
});

describe("run queue offline (AGENT_QUEUE=redis, Redis stopped)", () => {
  it("fails fast instead of hanging on a queue that never answers", async () => {
    const started = Date.now();
    await expect(assertQueueReachable()).rejects.toBeInstanceOf(QueueUnavailableError);
    expect(Date.now() - started).toBeLessThan(3_000);
  });

  it("does not create a run, and explains why", async () => {
    setSandboxClientForTests(new SandboxClient("http://manager:4100", "t", async () => Response.json({ ok: true })));
    await createUser("user_queue_down");
    const game = await createGame("user_queue_down");
    const error = await createRun("user_queue_down", game.id, { kind: "prompt", text: "a tiny game" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(QueueUnavailableError);
    expect(await db().select().from(agentRuns).where(eq(agentRuns.gameId, game.id))).toEqual([]);
    const response = runErrorResponse(error);
    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body.code).toBe("queue-offline");
    expect(body.error).toContain("npm run services");
  });

  it("shows the queue outage on the new game page", async () => {
    setSandboxClientForTests(new SandboxClient("http://manager:4100", "t", async () => Response.json({ ok: true })));
    const readiness = await agentReadiness();
    expect(readiness.queue).toEqual({ mode: "redis", reachable: false });
    expect(blockingOutage(readiness)).toBe("queue");
  });
});
