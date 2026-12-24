import { readFileSync } from "node:fs";

import { afterEach, describe, expect, it, vi } from "vitest";


// serverEnv() caches its result, so each case loads a fresh copy of the module.
async function loadEnv() {
  vi.resetModules();
  return (await import("@/lib/env")).serverEnv;
}

describe("serverEnv", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("uses DATABASE_URL when it is set", async () => {
    vi.stubEnv("DATABASE_URL", "postgres://u:p@db.example:5432/app");
    expect((await loadEnv())().DATABASE_URL).toBe("postgres://u:p@db.example:5432/app");
  });

  it("falls back to the local compose database in development, with a warning", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("DATABASE_URL", "");
    vi.stubEnv("POSTGRES_PASSWORD", "p@ss word");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect((await loadEnv())().DATABASE_URL).toBe("postgres://gamesmith:p%40ss%20word@localhost:5432/gamesmith");
    expect(warn).toHaveBeenCalledOnce();
  });

  it("explains what to set when there is neither DATABASE_URL nor a local password", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("DATABASE_URL", "");
    vi.stubEnv("POSTGRES_PASSWORD", "");
    expect(await loadEnv()).toThrow(/POSTGRES_PASSWORD/);
  });

  it("refuses to start in production without DATABASE_URL", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DATABASE_URL", "");
    expect(await loadEnv()).toThrow(/DATABASE_URL/);
  });

  it("rejects a non-postgres URL", async () => {
    vi.stubEnv("DATABASE_URL", "mysql://u:p@localhost/app");
    expect(await loadEnv()).toThrow(/postgres:\/\//);
  });

  it("requires an encryption keyring in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DATABASE_URL", "postgres://u:p@db.example:5432/app");
    vi.stubEnv("KEY_ENCRYPTION_KEYS", "");
    expect(await loadEnv()).toThrow(/KEY_ENCRYPTION_KEYS/);
    vi.stubEnv("KEY_ENCRYPTION_KEYS", "1:tooshort");
    expect(await loadEnv()).toThrow(/32 bytes/);
  });

  it("uses a fixed development keyring outside production, with a warning", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("KEY_ENCRYPTION_KEYS", "");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect((await loadEnv())().KEY_ENCRYPTION_KEYS).toMatch(/^0:/);
    expect(warn.mock.calls.flat().join(" ")).toMatch(/KEY_ENCRYPTION_KEYS/);
  });

  it("treats blank platform keys as unset", async () => {
    vi.stubEnv("PLATFORM_OPENAI_API_KEY", "   ");
    expect((await loadEnv())().PLATFORM_OPENAI_API_KEY).toBeUndefined();
  });

  describe("agent queue", () => {
    it("runs inline in development and builds the local Redis URL from its password", async () => {
      vi.stubEnv("NODE_ENV", "development");
      vi.stubEnv("REDIS_URL", "");
      vi.stubEnv("REDIS_PASSWORD", "r/pw");
      const env = (await loadEnv())();
      expect(env.AGENT_QUEUE).toBe("inline");
      expect(env.REDIS_URL).toBe("redis://:r%2Fpw@127.0.0.1:6379");
    });

    it("uses Redis in production and requires REDIS_URL there", async () => {
      stubProduction();
      vi.stubEnv("REDIS_URL", "");
      expect(await loadEnv()).toThrow(/REDIS_URL/);
      vi.stubEnv("REDIS_URL", "redis://redis:6379");
      const env = (await loadEnv())();
      expect(env.AGENT_QUEUE).toBe("redis");
      expect(env.RATE_LIMIT_STORE).toBe("redis");
    });

    it("refuses inline runs in production", async () => {
      stubProduction();
      vi.stubEnv("AGENT_QUEUE", "inline");
      expect(await loadEnv()).toThrow(/AGENT_QUEUE/);
    });

    it("counts rate limits in memory outside production", async () => {
      vi.stubEnv("NODE_ENV", "development");
      expect((await loadEnv())().RATE_LIMIT_STORE).toBe("memory");
    });
  });

  describe("production", () => {
    it("accepts a complete, secure configuration", async () => {
      stubProduction();
      const env = (await loadEnv())();
      expect(env.SANDBOX_PREVIEW_ORIGIN).toBe("https://preview.gsbox.dev");
    });

    it("lists every problem at once, naming variables without echoing secrets", async () => {
      stubProduction();
      vi.stubEnv("CLERK_SECRET_KEY", "");
      vi.stubEnv("SANDBOX_MANAGER_TOKEN", "short-secret-value");
      vi.stubEnv("SANDBOX_PREVIEW_ORIGIN", "http://preview.gsbox.dev");
      vi.stubEnv("RATE_LIMIT_STORE", "memory");
      const message = errorOf(await loadEnv());
      expect(message).toMatch(/CLERK_SECRET_KEY: required/);
      expect(message).toMatch(/SANDBOX_MANAGER_TOKEN: must be at least 32/);
      expect(message).toMatch(/SANDBOX_PREVIEW_ORIGIN: must be an https/);
      expect(message).toMatch(/RATE_LIMIT_STORE: must be redis/);
      expect(message).not.toContain("short-secret-value");
    });

    it("refuses the public development keyring", async () => {
      stubProduction();
      const { createHash } = await import("node:crypto");
      vi.stubEnv("KEY_ENCRYPTION_KEYS", `0:${createHash("sha256").update("gamesmith-development-keyring").digest("base64")}`);
      expect(await loadEnv()).toThrow(/public development key/);
    });

    it("requires Clerk live keys unless development keys are explicitly allowed", async () => {
      stubProduction();
      vi.stubEnv("CLERK_SECRET_KEY", "sk_test_abc");
      vi.stubEnv("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", "pk_test_abc");
      expect(await loadEnv()).toThrow(/development \(sk_test_\) keys/);
      vi.stubEnv("CLERK_ALLOW_DEVELOPMENT_KEYS", "true");
      expect((await loadEnv())().CLERK_SECRET_KEY).toBe("sk_test_abc");
      vi.stubEnv("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", "pk_live_abc");
      expect(await loadEnv()).toThrow(/one is a live key/);
    });

    it("requires sandboxes, with https previews on a host of their own", async () => {
      stubProduction();
      vi.stubEnv("SANDBOX_MANAGER_URL", "");
      expect(await loadEnv()).toThrow(/SANDBOX_MANAGER_URL: required/);

      stubProduction();
      vi.stubEnv("SANDBOX_PREVIEW_ORIGIN", "https://gamesmith.app");
      expect(await loadEnv()).toThrow(/different host/);
      // Cookies ignore ports: another port on the app's host is the same jar.
      vi.stubEnv("SANDBOX_PREVIEW_ORIGIN", "https://gamesmith.app:8443");
      expect(await loadEnv()).toThrow(/different host/);
      // Under the app's host, game code gets the app's domain cookies and Clerk's FAPI trusts it.
      vi.stubEnv("SANDBOX_PREVIEW_ORIGIN", "https://play.gamesmith.app");
      expect(await loadEnv()).toThrow(/must not be a subdomain of the app/);
    });

    it("accepts a sibling subdomain for previews, with a warning about same-site isolation", async () => {
      stubProduction();
      vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://gamesmith.sanskarshukla.com");
      vi.stubEnv("SANDBOX_PREVIEW_ORIGIN", "https://play-gamesmith.sanskarshukla.com");
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      expect((await loadEnv())().SANDBOX_PREVIEW_ORIGIN).toBe("https://play-gamesmith.sanskarshukla.com");
      expect(warn).toHaveBeenCalledOnce();
      expect(String(warn.mock.calls[0]?.[0])).toMatch(/same site as the app \(sanskarshukla\.com\)/);
    });

    it("treats empty optional settings (KEY= in an env file) as not set", async () => {
      stubProduction();
      vi.stubEnv("CLERK_WEBHOOK_SIGNING_SECRET", "");
      vi.stubEnv("PUBLISH_CONTENT_ORIGIN", "");
      vi.stubEnv("SENTRY_DSN", "");
      const env = (await loadEnv())();
      expect(env.CLERK_WEBHOOK_SIGNING_SECRET).toBeUndefined();
      expect(env.PUBLISH_CONTENT_ORIGIN).toBeUndefined();
    });

    it("does not warn when previews are on a separate domain", async () => {
      stubProduction();
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      (await loadEnv())();
      expect(warn).not.toHaveBeenCalled();
    });

    it("requires an https app URL, except on a loopback host", async () => {
      stubProduction();
      vi.stubEnv("NEXT_PUBLIC_APP_URL", "http://gamesmith.app");
      expect(await loadEnv()).toThrow(/NEXT_PUBLIC_APP_URL: must be an https/);
      vi.stubEnv("NEXT_PUBLIC_APP_URL", "http://app.localhost:18080");
      vi.stubEnv("SANDBOX_PREVIEW_ORIGIN", "http://preview.localhost:18081");
      expect((await loadEnv())().NEXT_PUBLIC_APP_URL).toBe("http://app.localhost:18080");
    });
  });
});

describe("siteOf", () => {
  it("groups hosts that can share cookies", async () => {
    vi.resetModules();
    const { siteOf } = await import("@/lib/env");
    expect(siteOf("preview.gsbox.dev")).toBe("gsbox.dev");
    expect(siteOf("gamesmith.app")).toBe("gamesmith.app");
    expect(siteOf("a.b.example.co.uk")).toBe("example.co.uk");
  });
});

/** A complete production environment; tests then break one thing. */
function stubProduction() {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("DATABASE_URL", "postgres://u:p@postgres:5432/app");
  vi.stubEnv("KEY_ENCRYPTION_KEYS", `1:${Buffer.alloc(32, 9).toString("base64")}`);
  vi.stubEnv("REDIS_URL", "redis://:pw@redis:6379");
  vi.stubEnv("AGENT_QUEUE", "");
  vi.stubEnv("RATE_LIMIT_STORE", "");
  vi.stubEnv("CLERK_SECRET_KEY", "sk_live_abc");
  vi.stubEnv("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY", "pk_live_abc");
  vi.stubEnv("CLERK_ALLOW_DEVELOPMENT_KEYS", "");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://gamesmith.app");
  vi.stubEnv("SANDBOX_MANAGER_URL", "http://sandbox-manager:4100");
  vi.stubEnv("SANDBOX_MANAGER_TOKEN", "x".repeat(64));
  vi.stubEnv("SANDBOX_PREVIEW_ORIGIN", "https://preview.gsbox.dev");
}

function errorOf(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("expected serverEnv() to throw");
}

describe(".env.example", () => {
  it("documents every variable lib/env.ts reads", () => {
    const source = readFileSync("lib/env.ts", "utf8");
    const block = source.slice(source.indexOf("const schema = z.object({"), source.indexOf("export type ServerEnv"));
    const keys = [...block.matchAll(/^  ([A-Z][A-Z0-9_]+):/gm)].map((m) => m[1]).filter((k) => k !== "NODE_ENV");
    expect(keys.length).toBeGreaterThan(20);
    const example = readFileSync(".env.example", "utf8");
    const documented = new Set([...example.matchAll(/^#?\s*([A-Z][A-Z0-9_]+)=/gm)].map((m) => m[1]));
    expect(keys.filter((k) => !documented.has(k))).toEqual([]);
  });
});
