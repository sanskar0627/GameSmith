import "server-only";

import { Redis } from "ioredis";

import { serverEnv } from "@/lib/env";

export type RateLimitResult = {
  ok: boolean;
  remaining: number;
  retryAfterMs: number;
};

export interface RateLimitStore {
  hit(bucket: string, limit: number, windowMs: number): Promise<RateLimitResult>;
}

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

  private sweep(now: number) {
    if (this.buckets.size < 1000 || now - this.lastSweep < 60_000) return;
    this.lastSweep = now;
    for (const [bucket, { windowMs, log }] of this.buckets) {
      if (!log.length || log[log.length - 1] <= now - windowMs) this.buckets.delete(bucket);
    }
  }
}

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

export class RedisRateLimitStore implements RateLimitStore {
  private readonly redis: SlidingWindowRedis;
  private seq = 0;
  private readonly instance = Math.random().toString(36).slice(2, 10);

  constructor(redis: Redis, private readonly prefix = "gs:rl:") {
    redis.defineCommand("gsSlidingWindow", { numberOfKeys: 1, lua: SLIDING_WINDOW });
    this.redis = redis as SlidingWindowRedis;
  }

  async hit(bucket: string, limit: number, windowMs: number): Promise<RateLimitResult> {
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

function limitRedis(url: string): Redis {
  globalForRateLimit.__gsRateLimitRedis ??= new Redis(url, {
    maxRetriesPerRequest: 1,
    commandTimeout: 500,
    connectTimeout: 2_000,
    lazyConnect: false,
  }).on("error", () => {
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

export function setRateLimitStoreForTests(store: RateLimitStore | null) {
  globalForRateLimit.__gsRateLimitStore = store ?? undefined;
}

export async function closeRateLimitConnections() {
  const redis = globalForRateLimit.__gsRateLimitRedis;
  globalForRateLimit.__gsRateLimitRedis = undefined;
  globalForRateLimit.__gsRateLimitStore = undefined;
  if (redis) await redis.quit().catch(() => redis.disconnect());
}

export type RateLimiterOptions = {
  name: string;
  limit: number;
  windowMs: number;
  store?: RateLimitStore;
};

export class RateLimiter {
  constructor(private readonly options: RateLimiterOptions) {}

  check(key: string): Promise<RateLimitResult> {
    const { name, limit, windowMs, store } = this.options;
    return (store ?? defaultStore()).hit(`${name}:${key}`, limit, windowMs);
  }

  async take(key: string): Promise<boolean> {
    return (await this.check(key)).ok;
  }
}

export function clientIp(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for");
  const last = forwarded?.split(",").map((s) => s.trim()).filter(Boolean).at(-1);
  return last || headers.get("x-real-ip")?.trim() || "unknown";
}

export function tooManyRequests(result: RateLimitResult, message = "Too many requests. Give it a minute."): Response {
  return Response.json(
    { error: message },
    { status: 429, headers: { "retry-after": String(Math.max(1, Math.ceil(result.retryAfterMs / 1000))), "cache-control": "no-store" } },
  );
}
