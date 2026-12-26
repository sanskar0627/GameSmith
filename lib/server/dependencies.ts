import "server-only";

import { agentMode, assertQueueReachable, QUEUE_PROBE_TIMEOUT_MS, queueWorkers } from "@/lib/server/agent/queue";
import { sandboxAvailability, type SandboxAvailability } from "@/lib/server/sandbox/service";
import type { OutageService } from "@/lib/system/outage";

export type QueueAvailability = { mode: "inline" } | { mode: "redis"; reachable: false } | { mode: "redis"; reachable: true; workers: number };

export type AgentReadiness = { sandbox: SandboxAvailability; queue: QueueAvailability };

async function queueAvailability(): Promise<QueueAvailability> {
  if (agentMode() !== "redis") return { mode: "inline" };
  try {
    await assertQueueReachable();
  } catch {
    return { mode: "redis", reachable: false };
  }
  const workers = await Promise.race([
    queueWorkers(),
    new Promise<number>((resolve) => setTimeout(() => resolve(-1), QUEUE_PROBE_TIMEOUT_MS)),
  ]).catch(() => -1);
  return { mode: "redis", reachable: true, workers };
}

export async function agentReadiness(): Promise<AgentReadiness> {
  const [sandbox, queue] = await Promise.all([sandboxAvailability(), queueAvailability()]);
  return { sandbox, queue };
}

export function blockingOutage(readiness: AgentReadiness): OutageService | null {
  if (readiness.sandbox === "offline") return "sandbox";
  if (readiness.queue.mode === "redis" && !readiness.queue.reachable) return "queue";
  if (readiness.queue.mode === "redis" && readiness.queue.workers === 0) return "worker";
  return null;
}
