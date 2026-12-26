import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";

const clerk = vi.hoisted(() => ({ userId: null as string | null }));
const users = vi.hoisted(() => ({ ensureUser: null as null | (() => Promise<unknown>) }));
vi.mock("@clerk/nextjs/server", () => ({
  auth: async () => ({ userId: clerk.userId, orgId: null, redirectToSignIn: () => {} }),
  currentUser: async () => null,
}));
vi.mock("@/lib/server/users", async (original) => {
  const actual = await original<typeof import("@/lib/server/users")>();
  return { ...actual, ensureUser: () => (users.ensureUser ? users.ensureUser() : actual.ensureUser()) };
});
vi.mock("next/headers", async (original) => {
  const actual = await original<typeof import("next/headers")>();
  return { ...actual, cookies: async () => ({ get: () => undefined }) };
});

import AppLayout from "@/app/(app)/layout";
import { POST as startRoute } from "@/app/api/games/[gameId]/sandbox/route";
import { POST as runsRoute } from "@/app/api/games/[gameId]/runs/route";
import { ServiceUnavailable } from "@/components/system/service-unavailable";
import { db } from "@/lib/db";
import { agentRuns } from "@/lib/db/schema";
import { DatabaseUnavailableError } from "@/lib/db/errors";
import { runErrorResponse } from "@/lib/server/agent/http";
import { createRun, SandboxOfflineError } from "@/lib/server/agent/service";
import { agentReadiness, blockingOutage } from "@/lib/server/dependencies";
import { SandboxClient } from "@/lib/server/sandbox/client";
import { sandboxAvailability, setSandboxClientForTests } from "@/lib/server/sandbox/service";

import { createGame, createUser } from "./support/factories";

const offlineManager = () =>
  new SandboxClient("http://127.0.0.1:1", "token", async () => {
    throw new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } });
  });
const onlineManager = () => new SandboxClient("http://manager:4100", "token", async () => Response.json({ ok: true }));
const ctx = (gameId: string) => ({ params: Promise.resolve({ gameId }) });
const sameOrigin = (url: string, init: RequestInit = {}) =>
  new Request(url, { ...init, headers: { "sec-fetch-site": "same-origin", "content-type": "application/json", ...(init.headers ?? {}) } });

afterEach(() => {
  setSandboxClientForTests(null);
  clerk.userId = null;
  users.ensureUser = null;
});

describe("app shell when Postgres is unavailable", () => {
  it("renders the service unavailable page instead of throwing to the error boundary", async () => {
    users.ensureUser = async () => {
      throw new DatabaseUnavailableError("ECONNREFUSED", "Cannot reach the database. Run `npm run services`.");
    };
    const element = (await AppLayout({ children: null })) as { type: unknown; props: Record<string, unknown> };
    expect(element.type).toBe(ServiceUnavailable);
    expect(element.props.service).toBe("database");
    expect(element.props.code).toBe("ECONNREFUSED");
  });

  it("asks for a migration when the schema is behind", async () => {
    users.ensureUser = async () => {
      throw Object.assign(new Error("Failed query"), { cause: { code: "42703" } });
    };
    const element = (await AppLayout({ children: null })) as { type: unknown; props: Record<string, unknown> };
    expect(element.type).toBe(ServiceUnavailable);
    expect(element.props.service).toBe("migrations");
  });

  it("still throws unrelated errors so real bugs reach the error boundary", async () => {
    users.ensureUser = async () => {
      throw new Error("a real bug");
    };
    await expect(AppLayout({ children: null })).rejects.toThrow("a real bug");
  });

  it("answers API calls with a 503 and a reason, not a 500", async () => {
    const response = runErrorResponse(new DatabaseUnavailableError("ECONNREFUSED", "hint"));
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: "database-offline" });
  });
});

describe("sandbox manager offline", () => {
  it("reports reachability without needing the manager to know the route", async () => {
    expect(await onlineManager().reachable()).toBe(true);
    expect(await offlineManager().reachable()).toBe(false);
    setSandboxClientForTests(offlineManager());
    expect(await sandboxAvailability()).toBe("offline");
    expect(blockingOutage(await agentReadiness())).toBe("sandbox");
    setSandboxClientForTests(onlineManager());
    expect(await agentReadiness()).toEqual({ sandbox: "ok", queue: { mode: "inline" } });
    expect(blockingOutage(await agentReadiness())).toBeNull();
    setSandboxClientForTests(null);
    expect(await sandboxAvailability()).toBe("unconfigured");
  });

  it("tells the preview that sandboxes are offline and how to start them", async () => {
    await createUser("user_degraded_preview");
    const game = await createGame("user_degraded_preview");
    clerk.userId = "user_degraded_preview";
    setSandboxClientForTests(offlineManager());
    const response = await startRoute(sameOrigin(`http://localhost/api/games/${game.id}/sandbox`, { method: "POST" }), ctx(game.id));
    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body.code).toBe("sandbox-offline");
    expect(body.error).toContain("npm run services");
  });

  it("refuses to start a run before charging or creating anything", async () => {
    await createUser("user_degraded_run");
    const game = await createGame("user_degraded_run");
    setSandboxClientForTests(offlineManager());
    await expect(createRun("user_degraded_run", game.id, { kind: "prompt", text: "make a game" })).rejects.toBeInstanceOf(SandboxOfflineError);
    expect(await db().select().from(agentRuns).where(eq(agentRuns.gameId, game.id))).toEqual([]);

    clerk.userId = "user_degraded_run";
    const response = await runsRoute(
      sameOrigin(`http://localhost/api/games/${game.id}/runs`, { method: "POST", body: JSON.stringify({ kind: "prompt", text: "make a game" }) }),
      ctx(game.id),
    );
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: "sandbox-offline" });
  });
});
