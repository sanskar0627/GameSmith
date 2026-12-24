import { Redis } from "ioredis";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  clientIp,
  closeRateLimitConnections,
  MemoryRateLimitStore,
  RateLimiter,
  RedisRateLimitStore,
  setRateLimitStoreForTests,
  tooManyRequests,
} from "@/lib/server/rate-limit";

describe("RateLimiter (memory)", () => {
  it("allows `limit` hits per sliding window, per key", async () => {
    let now = 0;
    const limiter = new RateLimiter({ name: "t", limit: 2, windowMs: 1000, store: new MemoryRateLimitStore(() => now) });
    expect([await limiter.take("a"), await limiter.take("a"), await limiter.take("a"), await limiter.take("b")]).toEqual([
      true,
      true,
      false,
      true,
    ]);
    now = 999;
    expect(await limiter.check("a")).toEqual({ ok: false, remaining: 0, retryAfterMs: 1 });
    now = 1000; // both t=0 hits have left the window
    expect(await limiter.check("a")).toEqual({ ok: true, remaining: 1, retryAfterMs: 0 });
  });

  it("slides instead of resetting at a fixed boundary", async () => {
    let now = 0;
    const limiter = new RateLimiter({ name: "t", limit: 2, windowMs: 1000, store: new MemoryRateLimitStore(() => now) });
    await limiter.take("a"); // t=0
    now = 600;
    await limiter.take("a"); // t=600
    now = 1100; // the t=0 hit left the window, the t=600 one has not
    expect(await limiter.take("a")).toBe(true);
    expect(await limiter.check("a")).toMatchObject({ ok: false, retryAfterMs: 500 });
  });

  it("keeps limiters with different names apart in one store", async () => {
    const store = new MemoryRateLimitStore();
    const a = new RateLimiter({ name: "a", limit: 1, windowMs: 60_000, store });
    const b = new RateLimiter({ name: "b", limit: 1, windowMs: 60_000, store });
    expect([await a.take("u"), await b.take("u"), await a.take("u")]).toEqual([true, true, false]);
  });

  it("uses the shared in-memory store by default outside production", async () => {
    setRateLimitStoreForTests(null);
    const limiter = new RateLimiter({ name: `default-${Date.now()}`, limit: 1, windowMs: 60_000 });
    expect([await limiter.take("u"), await limiter.take("u")]).toEqual([true, false]);
  });
});

describe("clientIp", () => {
  it("trusts the last X-Forwarded-For entry (the one our proxy appended)", () => {
    expect(clientIp(new Headers({ "x-forwarded-for": "6.6.6.6, 203.0.113.9" }))).toBe("203.0.113.9");
    expect(clientIp(new Headers({ "x-real-ip": "198.51.100.1" }))).toBe("198.51.100.1");
    expect(clientIp(new Headers())).toBe("unknown");
  });
});

describe("tooManyRequests", () => {
  it("answers 429 with Retry-After in whole seconds", async () => {
    const res = tooManyRequests({ ok: false, remaining: 0, retryAfterMs: 1500 }, "Slow down.");
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("2");
    expect(await res.json()).toEqual({ error: "Slow down." });
  });
});

/**
 * Against a real Redis. Runs when TEST_REDIS_URL is set, e.g.
 *   TEST_REDIS_URL=redis://:<password>@127.0.0.1:6379/15 npm test
 */
const redisUrl = process.env.TEST_REDIS_URL;

describe.skipIf(!redisUrl)("RateLimiter (Redis)", () => {
  let redis: Redis;
  const prefix = `gs:rl:test:${process.pid}:${Date.now()}:`;

  beforeAll(() => {
    redis = new Redis(redisUrl!);
  });

  // The default store lives on globalThis (one per process), so each case starts clean.
  beforeEach(() => setRateLimitStoreForTests(null));

  afterEach(() => {
    vi.unstubAllEnvs();
    setRateLimitStoreForTests(null);
  });

  afterAll(async () => {
    const keys = await redis.keys(`${prefix}*`);
    if (keys.length) await redis.del(...keys);
    await redis.quit();
    await closeRateLimitConnections();
  });

  it("enforces the limit atomically under concurrent hits from many clients", async () => {
    // Five separate connections stand in for five app instances.
    const clients = Array.from({ length: 5 }, () => new Redis(redisUrl!));
    try {
      const limiters = clients.map(
        (c) => new RateLimiter({ name: "burst", limit: 10, windowMs: 10_000, store: new RedisRateLimitStore(c, prefix) }),
      );
      const results = await Promise.all(Array.from({ length: 50 }, (_, i) => limiters[i % 5].take("user_1")));
      expect(results.filter(Boolean)).toHaveLength(10);
      expect(await redis.zcard(`${prefix}burst:user_1`)).toBe(10);
      expect(await redis.pttl(`${prefix}burst:user_1`)).toBeGreaterThan(9_000);
    } finally {
      await Promise.all(clients.map((c) => c.quit()));
    }
  });

  it("frees capacity as hits leave the window and reports retry-after", async () => {
    const limiter = new RateLimiter({ name: "slide", limit: 2, windowMs: 400, store: new RedisRateLimitStore(redis, prefix) });
    expect(await limiter.take("u")).toBe(true);
    expect(await limiter.take("u")).toBe(true);
    const denied = await limiter.check("u");
    expect(denied.ok).toBe(false);
    expect(denied.retryAfterMs).toBeGreaterThan(0);
    expect(denied.retryAfterMs).toBeLessThanOrEqual(400);
    await new Promise((r) => setTimeout(r, denied.retryAfterMs + 20));
    expect(await limiter.check("u")).toMatchObject({ ok: true });
  });

  it("is the default store when RATE_LIMIT_STORE=redis, shared across limiter instances", async () => {
    vi.stubEnv("RATE_LIMIT_STORE", "redis");
    vi.stubEnv("REDIS_URL", redisUrl!);
    vi.resetModules();
    const fresh = await import("@/lib/server/rate-limit");
    const name = `shared-${Date.now()}`;
    const one = new fresh.RateLimiter({ name, limit: 1, windowMs: 5_000 });
    const two = new fresh.RateLimiter({ name, limit: 1, windowMs: 5_000 });
    expect(await one.take("u")).toBe(true);
    expect(await two.take("u")).toBe(false);
    const stored = `${process.env.REDIS_KEY_PREFIX ?? "gs:"}rl:${name}:u`;
    expect(stored.startsWith("gs:test:")).toBe(true);
    expect(await redis.exists(stored)).toBe(1);
    await redis.del(stored);
    await fresh.closeRateLimitConnections();
  });

  it("falls back to memory when Redis is unreachable instead of failing requests", async () => {
    vi.stubEnv("RATE_LIMIT_STORE", "redis");
    vi.stubEnv("REDIS_URL", "redis://127.0.0.1:1");
    vi.resetModules();
    const fresh = await import("@/lib/server/rate-limit");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const limiter = new fresh.RateLimiter({ name: "down", limit: 1, windowMs: 5_000 });
    const started = Date.now();
    expect(await limiter.take("u")).toBe(true);
    expect(await limiter.take("u")).toBe(false);
    expect(Date.now() - started).toBeLessThan(3_000);
    expect(warn.mock.calls.flat().join(" ")).toMatch(/in-memory limits/);
    warn.mockRestore();
    await fresh.closeRateLimitConnections();
  });
});
