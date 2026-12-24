import "server-only";

import { sql } from "drizzle-orm";
import { Redis } from "ioredis";

import { db } from "@/lib/db";
import { explainDbError } from "@/lib/db/errors";
import { serverEnv } from "@/lib/env";

/**
 * Readiness: can this instance serve real traffic? Checks Postgres, Redis
 * and the sandbox manager in parallel, each with its own timeout, so one
 * hung dependency cannot hang the probe.
 *
 * Results are cached briefly per process: the endpoint is public, and a
 * flood of probes must not turn into a flood of database/Redis/manager calls.
 */

export type CheckStatus = "ok" | "down" | "skipped";
export type Check = { status: CheckStatus; ms: number };
export type Readiness = {
  status: "ok" | "down";
  checks: { db: Check; redis: Check; sandbox: Check };
};

export const CHECK_TIMEOUT_MS = 1_500;
const CACHE_MS = 2_000;

class TimeoutError extends Error {}

async function timed(name: string, enabled: boolean, probe: (signal: AbortSignal) => Promise<unknown>): Promise<Check> {
  if (!enabled) return { status: "skipped", ms: 0 };
  const started = performance.now();
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      probe(controller.signal),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new TimeoutError(`timed out after ${CHECK_TIMEOUT_MS} ms`));
        }, CHECK_TIMEOUT_MS);
      }),
    ]);
    return { status: "ok", ms: Math.round(performance.now() - started) };
  } catch (error) {
    const reason = name === "db" ? explainDbError(error) : error instanceof Error ? error.message : String(error);
    console.error(`[health] ${name} check failed: ${reason}`);
    return { status: "down", ms: Math.round(performance.now() - started) };
  } finally {
    clearTimeout(timer);
  }
}

const globalForHealth = globalThis as unknown as { __gsHealthRedis?: Redis; __gsHealthCache?: { at: number; value: Promise<Readiness> } };

function healthRedis(url: string): Redis {
  globalForHealth.__gsHealthRedis ??= new Redis(url, {
    maxRetriesPerRequest: 0,
    commandTimeout: CHECK_TIMEOUT_MS,
    connectTimeout: CHECK_TIMEOUT_MS,
    lazyConnect: true,
  }).on("error", () => {
    // Reported by the check itself.
  });
  return globalForHealth.__gsHealthRedis;
}

async function pingRedis(url: string) {
  const redis = healthRedis(url);
  if (redis.status === "wait" || redis.status === "end") await redis.connect();
  const pong = await redis.ping();
  if (pong !== "PONG") throw new Error(`unexpected reply ${pong}`);
}

async function pingManager(baseUrl: string, signal: AbortSignal) {
  // /healthz needs no token. A short timeout and no keep-alive reuse surprises.
  const res = await fetch(`${baseUrl.replace(/\/$/, "")}/healthz`, { cache: "no-store", signal });
  if (!res.ok) throw new Error(`manager answered ${res.status}`);
}

export async function checkReadiness(): Promise<Readiness> {
  const env = serverEnv();
  const redisUrl = env.REDIS_URL;
  const redisNeeded = Boolean(redisUrl) && (env.AGENT_QUEUE === "redis" || env.RATE_LIMIT_STORE === "redis");
  const managerUrl = env.SANDBOX_MANAGER_URL;

  const [dbCheck, redisCheck, sandboxCheck] = await Promise.all([
    timed("db", true, () => db().execute(sql`select 1`)),
    timed("redis", redisNeeded, () => pingRedis(redisUrl!)),
    timed("sandbox", Boolean(managerUrl && env.SANDBOX_MANAGER_TOKEN), (signal) => pingManager(managerUrl!, signal)),
  ]);
  const checks = { db: dbCheck, redis: redisCheck, sandbox: sandboxCheck };
  const down = Object.values(checks).some((c) => c.status === "down");
  return { status: down ? "down" : "ok", checks };
}

/** checkReadiness(), shared by concurrent callers and reused for 2 s. */
export function cachedReadiness(now = Date.now()): Promise<Readiness> {
  const cached = globalForHealth.__gsHealthCache;
  if (cached && now - cached.at < CACHE_MS) return cached.value;
  const value = checkReadiness();
  globalForHealth.__gsHealthCache = { at: now, value };
  return value;
}

/** Tests: forget the cached result and close the probe's Redis connection. */
export async function resetHealthForTests() {
  globalForHealth.__gsHealthCache = undefined;
  const redis = globalForHealth.__gsHealthRedis;
  globalForHealth.__gsHealthRedis = undefined;
  if (redis) await redis.quit().catch(() => redis.disconnect());
}
