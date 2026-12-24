import "server-only";

import { Queue } from "bullmq";
import { Redis } from "ioredis";

import { agentMode, redisOptions } from "@/lib/server/queue-config";

import { MemoryBus, RedisBus, type RunBus } from "./bus";

export { agentMode, redisOptions } from "@/lib/server/queue-config";

/**
 * How runs get executed.
 *
 * - "redis" (production): the app puts a job on the BullMQ queue
 *   `agent-runs`; the worker (worker/main.ts) runs it and streams events
 *   through Redis. The web process never calls a model.
 * - "inline" (local development default): the run executes inside the Next
 *   server process with an in-memory bus, so `npm run dev` is enough.
 */
export const QUEUE_NAME = "agent-runs";

export type RunJob = { runId: string };

const globalForAgent = globalThis as unknown as {
  __gsRedis?: Redis;
  __gsBus?: RunBus;
  __gsQueue?: Queue<RunJob>;
  __gsInline?: (runId: string) => Promise<unknown>;
};

export function redis(): Redis {
  globalForAgent.__gsRedis ??= new Redis({ ...redisOptions(), lazyConnect: false });
  return globalForAgent.__gsRedis;
}

export function runBus(): RunBus {
  if (!globalForAgent.__gsBus) {
    globalForAgent.__gsBus = agentMode() === "redis" ? new RedisBus(redis()) : new MemoryBus();
  }
  return globalForAgent.__gsBus;
}

/** Tests swap the bus (and the inline executor) in. */
export function setAgentRuntimeForTests(runtime: { bus?: RunBus; inline?: (runId: string) => Promise<unknown> } | null) {
  globalForAgent.__gsBus = runtime?.bus;
  globalForAgent.__gsInline = runtime?.inline;
}

function queue(): Queue<RunJob> {
  globalForAgent.__gsQueue ??= new Queue<RunJob>(QUEUE_NAME, { connection: redisOptions() });
  return globalForAgent.__gsQueue;
}

/** Hands a run to whoever executes runs in this deployment. */
export async function dispatchRun(runId: string): Promise<void> {
  if (agentMode() === "redis") {
    await queue().add("run", { runId }, { jobId: runId, attempts: 1, removeOnComplete: 1000, removeOnFail: 1000 });
    return;
  }
  const execute =
    globalForAgent.__gsInline ??
    (async (id: string) => {
      const { executeRun } = await import("./runner");
      await executeRun(id, { bus: runBus() });
    });
  // Fire and forget: the browser follows along over SSE.
  void execute(runId).catch((error) => console.error("[agent] inline run crashed", error));
}

/** Closes the queue and Redis connections (worker shutdown, tests). */
export async function closeAgentConnections() {
  await globalForAgent.__gsQueue?.close();
  globalForAgent.__gsQueue = undefined;
  globalForAgent.__gsRedis?.disconnect();
  globalForAgent.__gsRedis = undefined;
  globalForAgent.__gsBus = undefined;
}
