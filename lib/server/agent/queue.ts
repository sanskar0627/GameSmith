import "server-only";

import { Queue } from "bullmq";
import { Redis } from "ioredis";

import { reportError } from "@/lib/observability/report";
import { agentMode, redisOptions } from "@/lib/server/queue-config";

import { MemoryBus, RedisBus, type RunBus } from "./bus";

export { agentMode, redisOptions } from "@/lib/server/queue-config";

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

export function setAgentRuntimeForTests(runtime: { bus?: RunBus; inline?: (runId: string) => Promise<unknown> } | null) {
  globalForAgent.__gsBus = runtime?.bus;
  globalForAgent.__gsInline = runtime?.inline;
}

function queue(): Queue<RunJob> {
  globalForAgent.__gsQueue ??= new Queue<RunJob>(QUEUE_NAME, { connection: redisOptions() });
  return globalForAgent.__gsQueue;
}

export class QueueUnavailableError extends Error {
  constructor(cause?: unknown) {
    super("The run queue (Redis) is not reachable.", { cause });
    this.name = "QueueUnavailableError";
  }
}

export const QUEUE_PROBE_TIMEOUT_MS = 1_500;

export async function assertQueueReachable(): Promise<void> {
  if (agentMode() !== "redis") return;
  const probe = new Redis({
    ...redisOptions(),
    lazyConnect: true,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 0,
    connectTimeout: QUEUE_PROBE_TIMEOUT_MS,
    commandTimeout: QUEUE_PROBE_TIMEOUT_MS,
    retryStrategy: () => null,
  });
  probe.on("error", () => {});
  try {
    await probe.connect();
    await probe.ping();
  } catch (error) {
    throw new QueueUnavailableError(error);
  } finally {
    probe.disconnect();
  }
}

export type QueuedRunState = { state: "inline" } | { state: "picked-up" } | { state: "waiting"; workers: number };

export async function queuedRunState(runId: string): Promise<QueuedRunState> {
  if (agentMode() !== "redis") return { state: "inline" };
  const job = await queue().getJob(runId);
  const state = job ? await job.getState() : "unknown";
  if (state !== "waiting" && state !== "delayed" && state !== "prioritized" && state !== "waiting-children") return { state: "picked-up" };
  return { state: "waiting", workers: await queue().getWorkersCount() };
}

export async function queueWorkers(): Promise<number> {
  return queue().getWorkersCount();
}

export async function dispatchRun(runId: string): Promise<void> {
  if (agentMode() === "redis") {
    await assertQueueReachable();
    await queue().add("run", { runId }, { jobId: runId, attempts: 1, removeOnComplete: 1000, removeOnFail: 1000 });
    return;
  }
  const execute =
    globalForAgent.__gsInline ??
    (async (id: string) => {
      const { executeRun } = await import("./runner");
      await executeRun(id, { bus: runBus() });
    });
  void execute(runId).catch((error) => {
    console.error("[agent] inline run crashed", error);
    void reportError(error, { source: "agent", tags: { kind: "inline-run", runId } });
  });
}

export async function closeAgentConnections() {
  await globalForAgent.__gsQueue?.close();
  globalForAgent.__gsQueue = undefined;
  globalForAgent.__gsRedis?.disconnect();
  globalForAgent.__gsRedis = undefined;
  globalForAgent.__gsBus = undefined;
}
