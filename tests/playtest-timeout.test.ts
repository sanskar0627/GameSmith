import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { findChrome } from "@/lib/server/chrome";
import { analyze } from "@/lib/server/agent/playtest/analysis";
import { playInBrowser } from "@/lib/server/agent/playtest/browser";

const chrome = findChrome(process.env.TEST_CHROME_PATH);

const page = (script: string) => `<!doctype html><html><head><title>t</title></head><body><div>Press any key</div><canvas width="320" height="200"></canvas><script>
const c = document.querySelector("canvas").getContext("2d");
let t = 0;
const draw = () => { t++; c.fillStyle = "hsl(" + (t * 7 % 360) + ",70%,50%)"; c.fillRect(0, 0, 320, 200); c.fillStyle = "#fff"; c.fillRect((t * 5) % 300, 90, 20, 20); requestAnimationFrame(draw); };
requestAnimationFrame(draw);
${script}
</script></body></html>`;

const PAGES: Record<string, string> = {
  "/slow-input": page(`addEventListener("keydown", () => { const end = Date.now() + 60000; while (Date.now() < end) {} }, { once: true });`),
  "/frozen": page(`addEventListener("load", () => setTimeout(() => { for (;;) {} }, 0));`),
};

let server: Server;
let origin = "";

beforeAll(async () => {
  server = createServer((req, res) => {
    const body = PAGES[req.url ?? ""];
    res.writeHead(body ? 200 : 404, { "content-type": "text/html" });
    res.end(body ?? "");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

describe.skipIf(!chrome)("playtest time limit", () => {
  it("does not blame a running game for a playtest that ran out of time", { timeout: 90_000 }, async () => {
    const run = await playInBrowser({ url: `${origin}/slow-input`, chromePath: chrome!, inputs: ["Space"], timeoutMs: 20_000, viewport: { width: 320, height: 200 } });
    expect(run.observation.rafFrames).toBeGreaterThan(0);
    expect(run.observation.timedOutDuring).toBe("input");
    expect(run.observation.pageErrors).toEqual([]);
    const report = analyze({ ...run.observation, typecheck: { ok: true, errors: [] } });
    expect(report.checks.filter((c) => c.state === "fail")).toEqual([]);
    expect(report.verdict).not.toBe("fail");
    expect(report.checks.find((c) => c.id === "time")?.state).toBe("skip");
    expect(run.observation.phases?.load).toBeTypeOf("number");
  });

  it("still fails a game that freezes before it draws", { timeout: 90_000 }, async () => {
    const run = await playInBrowser({ url: `${origin}/frozen`, chromePath: chrome!, inputs: ["Space"], timeoutMs: 15_000, viewport: { width: 320, height: 200 } });
    const report = analyze({ ...run.observation, typecheck: { ok: true, errors: [] } });
    expect(report.verdict).toBe("fail");
    expect(report.problems.join("\n")).toMatch(/never got through its first frames|did not load: Playtest/);
  });
});
