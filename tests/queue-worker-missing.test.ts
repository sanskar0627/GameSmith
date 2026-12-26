import { Worker } from "bullmq";
import { Redis } from "ioredis";
import { afterAll, describe, expect, it, vi } from "vitest";

const redisUrl = vi.hoisted(() => {
  const url = process.env.TEST_REDIS_URL;
  if (url) {
    process.env.AGENT_QUEUE = "redis";
    process.env.REDIS_URL = url;
  }
  return url;
});
vi.mock("@clerk/nextjs/server", () => ({
  auth: async () => ({ userId: null, orgId: null, redirectToSignIn: () => {} }),
  currentUser: async () => null,
}));

import { closeAgentConnections, dispatchRun, QUEUE_NAME, queuedRunState, redisOptions } from "@/lib/server/agent/queue";
import { agentReadiness, blockingOutage } from "@/lib/server/dependencies";
import { SandboxClient } from "@/lib/server/sandbox/client";
import { setSandboxClientForTests } from "@/lib/server/sandbox/service";

describe.skipIf(!redisUrl)("queued run with no worker", () => {
  let worker: Worker | undefined;

  afterAll(async () => {
    await worker?.close();
    setSandboxClientForTests(null);
    await closeAgentConnections();
  });

  it("is reported as waiting for a worker, then picked up once one starts", async () => {
    const raw = new Redis(redisUrl!);
    const stale = await raw.keys(`bull:${QUEUE_NAME}:*`);
    if (stale.length) await raw.del(...stale);
    raw.disconnect();

    setSandboxClientForTests(new SandboxClient("http://manager:4100", "t", async () => Response.json({ ok: true })));
    expect(blockingOutage(await agentReadiness())).toBe("worker");

    const runId = crypto.randomUUID();
    await dispatchRun(runId);
    expect(await queuedRunState(runId)).toEqual({ state: "waiting", workers: 0 });

    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    worker = new Worker(QUEUE_NAME, () => held, { connection: redisOptions() });
    await worker.waitUntilReady();
    let state = await queuedRunState(runId);
    for (let i = 0; i < 50 && state.state !== "picked-up"; i++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      state = await queuedRunState(runId);
    }
    expect(state).toEqual({ state: "picked-up" });
    expect(blockingOutage(await agentReadiness())).toBeNull();
    release();
  });
});
