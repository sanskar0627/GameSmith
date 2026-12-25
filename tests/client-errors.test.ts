import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const clerk = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("@clerk/nextjs/server", () => ({
  auth: async () => ({ userId: clerk.userId, orgId: null, redirectToSignIn: () => {} }),
  currentUser: async () => null,
}));

import { POST } from "@/app/api/errors/route";
import { clientErrorPayload } from "@/lib/observability/client-report";
import { MemoryRateLimitStore, setRateLimitStoreForTests } from "@/lib/server/rate-limit";

let logged: string[] = [];

beforeEach(() => {
  setRateLimitStoreForTests(new MemoryRateLimitStore());
  clerk.userId = "user_crash";
  logged = [];
  vi.spyOn(console, "error").mockImplementation((line: unknown) => void logged.push(String(line)));
});

afterEach(() => {
  vi.restoreAllMocks();
  setRateLimitStoreForTests(null);
});

const post = (body: unknown) =>
  POST(
    new Request("http://app.test/api/errors", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );

describe("browser crash reports", () => {
  it("only takes reports from signed-in users", async () => {
    clerk.userId = null;
    expect((await post({ boundary: "root", message: "boom" })).status).toBe(401);
    expect(logged).toHaveLength(0);
  });

  it("reports a client-side crash as one structured log line", async () => {
    const crash = new TypeError("cannot read properties of undefined");
    crash.stack = "TypeError: cannot read properties of undefined\n    at render (http://app.test/_next/static/chunks/page.js:10:5)";
    const res = await post(clientErrorPayload(crash, "app", "/games/abc"));
    expect(res.status).toBe(204);
    expect(logged).toHaveLength(1);
    expect(JSON.parse(logged[0]!)).toMatchObject({
      level: "error",
      source: "browser",
      path: "/games/abc",
      type: "TypeError",
      message: "cannot read properties of undefined",
    });
  });

  it("skips errors the server already reported under a digest", async () => {
    const crash = Object.assign(new Error("server side"), { digest: "123456" });
    const payload = clientErrorPayload(crash, "root", "/");
    expect(payload).toEqual({ boundary: "root", digest: "123456", path: "/" });
    expect((await post(payload)).status).toBe(204);
    expect(logged).toHaveLength(0);
  });

  it("refuses junk, oversized bodies and floods", async () => {
    expect((await post("not json")).status).toBe(400);
    expect((await post({ boundary: "nope" })).status).toBe(400);
    expect((await post({ boundary: "app", path: "https://evil.test/" })).status).toBe(400);
    expect((await post({ boundary: "app", message: "x".repeat(9000) })).status).toBe(413);
    const statuses: number[] = [];
    clerk.userId = "user_flood";
    for (let i = 0; i < 22; i++) statuses.push((await post({ boundary: "app", message: "boom" })).status);
    expect(statuses.slice(0, 20).every((s) => s === 204)).toBe(true);
    expect(statuses.slice(20)).toEqual([429, 429]);
  });
});
