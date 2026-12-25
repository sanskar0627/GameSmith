import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { describe, expect, it, vi } from "vitest";

import { optionalServiceWarnings } from "@/lib/observability/boot";
import { isFrameworkSignal } from "@/lib/observability/process";
import { buildEvent, DEFAULT_SENTRY_DSN, parseDsn, reportError, sentryDsn, stackFrames } from "@/lib/observability/report";

describe("error reporting", () => {
  it("parses a Sentry DSN into its envelope endpoint", () => {
    expect(parseDsn("https://abc123@o1.ingest.sentry.io/42")).toMatchObject({
      endpoint: "https://o1.ingest.sentry.io/api/42/envelope/",
      publicKey: "abc123",
    });
    expect(parseDsn("http://k@localhost:9000/sub/7")?.endpoint).toBe("http://localhost:9000/sub/api/7/envelope/");
    expect(parseDsn("")).toBeUndefined();
    expect(parseDsn("https://o1.ingest.sentry.io/42")).toBeUndefined();
    expect(parseDsn("not a url")).toBeUndefined();
  });

  it("turns a V8 stack into frames, oldest first", () => {
    const frames = stackFrames("Error: x\n    at inner (/app/lib/a.ts:3:5)\n    at /app/node_modules/x/y.js:1:2");
    expect(frames).toEqual([
      { function: "<anonymous>", filename: "/app/node_modules/x/y.js", lineno: 1, colno: 2, in_app: false },
      { function: "inner", filename: "/app/lib/a.ts", lineno: 3, colno: 5, in_app: true },
    ]);
  });

  it("never includes the query string", () => {
    const event = buildEvent(new Error("boom"), { source: "request", method: "GET", path: "/g/1?token=secret" });
    expect(event.request).toEqual({ method: "GET", url: "/g/1" });
    expect(JSON.stringify(event)).not.toContain("secret");
  });

  it("logs one JSON line and sends nothing without a DSN", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await reportError(new TypeError("bad"), { source: "worker" }, { NODE_ENV: "test" });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(JSON.parse(error.mock.calls[0][0] as string)).toMatchObject({ level: "error", source: "worker", type: "TypeError", message: "bad" });
    error.mockRestore();
    fetchSpy.mockRestore();
  });

  it("sends an envelope to Sentry when a DSN is set", async () => {
    const received: { auth?: string; body: string }[] = [];
    const server = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        received.push({ auth: req.headers["x-sentry-auth"] as string, body });
        res.end("{}");
      });
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as AddressInfo).port;
    vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await reportError(new Error("kaboom"), { source: "request", path: "/x" }, {
        NODE_ENV: "production",
        SENTRY_DSN: `http://pubkey@127.0.0.1:${port}/5`,
      });
    } finally {
      server.close();
      vi.restoreAllMocks();
    }
    expect(received).toHaveLength(1);
    expect(received[0].auth).toContain("sentry_key=pubkey");
    const [header, item, event] = received[0].body.split("\n").map((l) => JSON.parse(l));
    expect(header.event_id).toBe(event.event_id);
    expect(item).toEqual({ type: "event" });
    expect(event).toMatchObject({ environment: "production", exception: { values: [{ type: "Error", value: "kaboom" }] } });
  });

  it("uses the built-in DSN only in production, and none when turned off", () => {
    const env = (vars: Record<string, string>) => vars as NodeJS.ProcessEnv;
    expect(sentryDsn(env({ NODE_ENV: "production" }))).toBe(DEFAULT_SENTRY_DSN);
    expect(sentryDsn(env({ NODE_ENV: "production", SENTRY_DSN: "  " }))).toBe(DEFAULT_SENTRY_DSN);
    expect(sentryDsn(env({ NODE_ENV: "production", SENTRY_DSN: "https://k@o1.ingest.sentry.io/9" }))).toBe("https://k@o1.ingest.sentry.io/9");
    expect(sentryDsn(env({ NODE_ENV: "production", SENTRY_DSN: "off" }))).toBeUndefined();
    expect(sentryDsn(env({ NODE_ENV: "production", SENTRY_DSN: "None" }))).toBeUndefined();
    expect(sentryDsn(env({ NODE_ENV: "development" }))).toBeUndefined();
    expect(sentryDsn(env({ NODE_ENV: "test" }))).toBeUndefined();
    expect(parseDsn(DEFAULT_SENTRY_DSN)?.endpoint).toBe("https://o4511943031062528.ingest.us.sentry.io/api/4512661584216064/envelope/");
  });

  it("warns about missing optional services only when they are off", () => {
    const env = (vars: Record<string, string>) => vars as NodeJS.ProcessEnv;
    expect(optionalServiceWarnings(env({ NODE_ENV: "production", RESEND_API_KEY: "re_x" }))).toEqual([]);
    const warnings = optionalServiceWarnings(env({ NODE_ENV: "production", SENTRY_DSN: "off" }));
    expect(warnings).toHaveLength(2);
    expect(warnings.join(" ")).toContain("SENTRY_DSN");
    expect(warnings.join(" ")).toContain("RESEND_API_KEY");
  });

  it("ignores framework control flow in process-level reports", () => {
    expect(isFrameworkSignal(Object.assign(new Error("x"), { digest: "NEXT_REDIRECT;replace;/;307;" }))).toBe(true);
    expect(isFrameworkSignal(Object.assign(new Error("x"), { digest: "DYNAMIC_SERVER_USAGE" }))).toBe(true);
    expect(isFrameworkSignal(new Error("real"))).toBe(false);
    expect(isFrameworkSignal("text")).toBe(false);
  });
});
