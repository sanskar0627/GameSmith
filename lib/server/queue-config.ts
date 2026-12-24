import "server-only";

import type { ConnectionOptions } from "bullmq";

import { serverEnv } from "@/lib/env";

export function agentMode(): "redis" | "inline" {
  return serverEnv().AGENT_QUEUE;
}

export function redisOptions(): ConnectionOptions & { host: string; port: number } {
  const url = serverEnv().REDIS_URL;
  if (!url) throw new Error("REDIS_URL is not set (AGENT_QUEUE=redis needs Redis).");
  const u = new URL(url);
  return {
    host: u.hostname,
    port: Number(u.port || 6379),
    username: u.username ? decodeURIComponent(u.username) : undefined,
    password: u.password ? decodeURIComponent(u.password) : undefined,
    db: u.pathname.length > 1 ? Number(u.pathname.slice(1)) : undefined,
    tls: u.protocol === "rediss:" ? {} : undefined,
    maxRetriesPerRequest: null,
  };
}
