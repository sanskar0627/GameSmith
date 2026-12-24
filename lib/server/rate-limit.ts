import "server-only";

import { Redis } from "ioredis";

import { serverEnv } from "@/lib/env";

/**
 * Sliding-window rate limits shared by every app and worker process.
 *
 * Production keeps the hit log in Redis (one sorted set per bucket, updated
 * by a Lua script so the check and the hit are one atomic step, and timed by
 * the Redis clock so app instances agree). Development and tests use the
 * in-memory store unless RATE_LIMIT_STORE=redis.
 *
 * If Redis is unreachable the limiter falls back to this process's memory
 * instead of failing the request: limits get looser (per instance), never
 * absent.
 */

export type RateLimitResult = {
  ok: boolean;
  /** Hits left in the current window after this one. */
  remaining: number;
  /** When `ok` is false: how long until the next hit would be allowed. */
  retryAfterMs: number;
};

export interface RateLimitStore {
  hit(bucket: string, limit: number, windowMs: number): Promise<RateLimitResult>;
}

/** Sliding-window log in this process's memory. */
export class MemoryRateLimitStore implements RateLimitStore {
  private buckets = new Map<string, { windowMs: number; log: number[] }>();
  private lastSweep = 0;

  constructor(private readonly now: () => number = Date.now) {}

  async hit(bucket: string, limit: number, windowMs: number): Promise<RateLimitResult> {
    const now = this.now();
    const log = (this.buckets.get(bucket)?.log ?? []).filter((t) => t > now - windowMs);
    let result: RateLimitResult;
    if (log.length < limit) {
      log.push(now);
      result = { ok: true, remaining: limit - log.length, retryAfterMs: 0 };
    } else {
      result = { ok: false, remaining: 0, retryAfterMs: Math.max(1, log[0] + windowMs - now) };
    }
    this.buckets.set(bucket, { windowMs, log });
    this.sweep(now);
    return result;
  }

  /** Drops buckets whose newest hit has left their window, at most once a minute. */
  private sweep(now: number) {
    if (this.buckets.size < 1000 || now - this.lastSweep < 60_000) return;
    this.lastSweep = now;
    for (const [bucket, { windowMs, log }] of this.buckets) {
      if (!log.length || log[log.length - 1] <= now - windowMs) this.buckets.delete(bucket);
    }
  }
}

/**
 * KEYS[1] bucket, ARGV[1] limit, ARGV[2] window ms, ARGV[3] unique member.
 * Returns { allowed (0/1), remaining, retryAfterMs }.
 */
const SLIDING_WINDOW = `
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
local limit = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now - window)
local count = redis.call('ZCARD', KEYS[1])
if count < limit then
  redis.call('ZADD', KEYS[1], now, ARGV[3])
  redis.call('PEXPIRE', KEYS[1], window)
  return {1, limit - count - 1, 0}
end
local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
local retry = window
if oldest[2] then retry = tonumber(oldest[2]) + window - now end
if retry < 1 then retry = 1 end
return {0, 0, retry}
`;

type SlidingWindowRedis = Redis & {
  gsSlidingWindow(key: string, limit: number, windowMs: number, member: string): Promise<[number, number, number]>;
};

/** Sliding-window log in Redis. Atomic per bucket. */
export class RedisRateLimitStore implements RateLimitStore {
  private readonly redis: SlidingWindowRedis;
  private seq = 0;
  private readonly instance = Math.random().toString(36).slice(2, 10);

  constructor(redis: Redis, private readonly prefix = "gs:rl:") {
    redis.defineCommand("gsSlidingWindow", { numberOfKeys: 1, lua: SLIDING_WINDOW });
    this.redis = redis as SlidingWindowRedis;
  }

  async hit(bucket: string, limit: number, windowMs: number): Promise<RateLimitResult> {
    // Unique per hit so two hits in the same millisecond both count.
    const member = `${this.instance}:${process.pid}:${++this.seq}`;
    const [allowed, remaining, retryAfterMs] = await this.redis.gsSlidingWindow(
      `${this.prefix}${bucket}`,
      limit,
      windowMs,
      member,
    );
    return { ok: allowed === 1, remaining, retryAfterMs };
  }
}

/** Tries Redis; on any Redis error answers from memory (and says so in the log, at most once a minute). */
class FallbackStore implements RateLimitStore {
  private lastWarning = 0;

  constructor(
    private readonly primary: RateLimitStore,
    private readonly fallback: RateLimitStore,
  ) {}

  async hit(bucket: string, limit: number, windowMs: number): Promise<RateLimitResult> {
    try {
      return await this.primary.hit(bucket, limit, windowMs);
    } catch (error) {
      if (Date.now() - this.lastWarning > 60_000) {
        this.lastWarning = Date.now();
        console.warn(`[rate-limit] Redis unavailable, using in-memory limits: ${error instanceof Error ? error.message : error}`);
      }
      return this.fallback.hit(bucket, limit, windowMs);
    }
  }
}

const globalForRateLimit = globalThis as unknown as { __gsRateLimitStore?: RateLimitStore; __gsRateLimitRedis?: Redis };

/**
 * A Redis connection for limits only. Commands give up after 500 ms (one
 * retry) so a Redis outage costs a request half a second, not a hang.
 */
function limitRedis(url: string): Redis {
  globalForRateLimit.__gsRateLimitRedis ??= new Redis(url, {
    maxRetriesPerRequest: 1,
    commandTimeout: 500,
    connectTimeout: 2_000,
    lazyConnect: false,
  }).on("error", () => {
    // Reported by FallbackStore when a hit actually fails; ioredis reconnects by itself.
  });
  return globalForRateLimit.__gsRateLimitRedis;
}

function defaultStore(): RateLimitStore {
  if (globalForRateLimit.__gsRateLimitStore) return globalForRateLimit.__gsRateLimitStore;
  const env = serverEnv();
  const memory = new MemoryRateLimitStore();
  globalForRateLimit.__gsRateLimitStore =
    env.RATE_LIMIT_STORE === "redis" && env.REDIS_URL
      ? new FallbackStore(new RedisRateLimitStore(limitRedis(env.REDIS_URL), `${env.REDIS_KEY_PREFIX}rl:`), memory)
      : memory;
  return globalForRateLimit.__gsRateLimitStore;
}

/** Tests swap the store (null restores the default). */
export function setRateLimitStoreForTests(store: RateLimitStore | null) {
  globalForRateLimit.__gsRateLimitStore = store ?? undefined;
}

/** Closes the limiter's Redis connection (worker shutdown, tests). */
export async function closeRateLimitConnections() {
  const redis = globalForRateLimit.__gsRateLimitRedis;
  globalForRateLimit.__gsRateLimitRedis = undefined;
  globalForRateLimit.__gsRateLimitStore = undefined;
  if (redis) await redis.quit().catch(() => redis.disconnect());
}

export type RateLimiterOptions = {
  /** Bucket namespace, e.g. "sandbox-start". Keys from different limiters never collide. */
  name: string;
  limit: number;
  windowMs: number;
  /** Defaults to the shared store (Redis in production). */
  store?: RateLimitStore;
};

export class RateLimiter {
  constructor(private readonly options: RateLimiterOptions) {}

  /** Records a hit for `key` (a user id, or `ip:<address>`). */
  check(key: string): Promise<RateLimitResult> {
    const { name, limit, windowMs, store } = this.options;
    return (store ?? defaultStore()).hit(`${name}:${key}`, limit, windowMs);
  }

  /** Records a hit. Resolves false when the caller is over the limit. */
  async take(key: string): Promise<boolean> {
    return (await this.check(key)).ok;
  }
}

/**
 * The client's address as seen by our reverse proxy. Caddy replaces any
 * X-Forwarded-For sent by an untrusted client and appends the real peer, so
 * the last entry is the one we can trust. Never use this for authentication.
 */
export function clientIp(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for");
  const last = forwarded?.split(",").map((s) => s.trim()).filter(Boolean).at(-1);
  return last || headers.get("x-real-ip")?.trim() || "unknown";
}

/** A 429 with Retry-After, for route handlers. */
export function tooManyRequests(result: RateLimitResult, message = "Too many requests. Give it a minute."): Response {
  return Response.json(
    { error: message },
    { status: 429, headers: { "retry-after": String(Math.max(1, Math.ceil(result.retryAfterMs / 1000))), "cache-control": "no-store" } },
  );
}
