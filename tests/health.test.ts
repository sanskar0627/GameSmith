import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { afterEach, describe, expect, it, vi } from "vitest";

// `connection()` needs a live Next.js request scope; outside one it is a no-op here.
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: async () => {},
}));

/** Fresh modules per case: serverEnv() and the health cache are per process. */
async function load() {
  const health = await import("@/lib/server/health");
  await health.resetHealthForTests();
  vi.resetModules();
  return {
    health: await import("@/lib/server/health"),
    ready: (await import("@/app/api/health/route")).GET,
    live: (await import("@/app/api/health/live/route")).GET,
  };
}

/** A fake sandbox manager: /healthz answers with `status`, or never when `hang`. */
async function manager(behaviour: { status?: number; hang?: boolean }): Promise<{ url: string; server: Server }> {
  const server = createServer((req, res) => {
    if (behaviour.hang) return;
    res.writeHead(req.url === "/healthz" ? (behaviour.status ?? 200) : 404, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server };
}

const servers: Server[] = [];

afterEach(async () => {
  vi.unstubAllEnvs();
  for (const s of servers.splice(0)) {
    s.closeAllConnections();
    await new Promise((r) => s.close(r));
  }
  const health = await import("@/lib/server/health");
  await health.resetHealthForTests();
});

describe("GET /api/health/live", () => {
  it("answers without touching any dependency", async () => {
    vi.stubEnv("DATABASE_URL", "postgres://nobody:nothing@127.0.0.1:1/none");
    const { live } = await load();
    const res = await live();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toMatchObject({ status: "ok" });
  });
});

describe("GET /api/health (readiness)", () => {
  it("is ok when the database answers and skips what isn't configured", async () => {
    vi.stubEnv("SANDBOX_MANAGER_URL", "");
    const { ready } = await load();
    const res = await ready();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = await res.json();
    expect(body).toMatchObject({
      status: "ok",
      checks: { db: { status: "ok" }, redis: { status: "skipped" }, sandbox: { status: "skipped" } },
    });
    expect(body.checks.db.ms).toBeGreaterThanOrEqual(0);
  });

  it("checks the sandbox manager and answers 503 when it is down", async () => {
    const up = await manager({});
    servers.push(up.server);
    vi.stubEnv("SANDBOX_MANAGER_URL", up.url);
    vi.stubEnv("SANDBOX_MANAGER_TOKEN", "t".repeat(32));
    let { ready } = await load();
    expect(await (await ready()).json()).toMatchObject({ status: "ok", checks: { sandbox: { status: "ok" } } });

    const broken = await manager({ status: 500 });
    servers.push(broken.server);
    vi.stubEnv("SANDBOX_MANAGER_URL", broken.url);
    ({ ready } = await load());
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await ready();
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ status: "down", checks: { db: { status: "ok" }, sandbox: { status: "down" } } });
    expect(error.mock.calls.flat().join(" ")).toMatch(/sandbox check failed: manager answered 500/);
  });

  it("gives up on a hung dependency after its timeout", async () => {
    const hung = await manager({ hang: true });
    servers.push(hung.server);
    vi.stubEnv("SANDBOX_MANAGER_URL", hung.url);
    vi.stubEnv("SANDBOX_MANAGER_TOKEN", "t".repeat(32));
    const { ready, health } = await load();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const started = Date.now();
    const res = await ready();
    const elapsed = Date.now() - started;
    expect(res.status).toBe(503);
    expect(elapsed).toBeGreaterThanOrEqual(health.CHECK_TIMEOUT_MS - 50);
    expect(elapsed).toBeLessThan(health.CHECK_TIMEOUT_MS + 1_000);
  });

  it("caches the result briefly so probe floods don't reach the dependencies", async () => {
    const { health } = await load();
    const first = health.cachedReadiness(1_000_000);
    expect(health.cachedReadiness(1_001_000)).toBe(first);
    expect(health.cachedReadiness(1_002_500)).not.toBe(first);
    await first;
  });

  it("reports Redis down when it is required and unreachable", async () => {
    vi.stubEnv("RATE_LIMIT_STORE", "redis");
    vi.stubEnv("REDIS_URL", "redis://127.0.0.1:1");
    const { ready } = await load();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await ready();
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ checks: { db: { status: "ok" }, redis: { status: "down" } } });
  });

  it.skipIf(!process.env.TEST_REDIS_URL)("pings a real Redis", async () => {
    vi.stubEnv("RATE_LIMIT_STORE", "redis");
    vi.stubEnv("REDIS_URL", process.env.TEST_REDIS_URL!);
    const { ready } = await load();
    const res = await ready();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ checks: { redis: { status: "ok" } } });
  });
});
