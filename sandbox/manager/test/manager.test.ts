import http from "node:http";
import type { AddressInfo } from "node:net";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { gunzipSync } from "node:zlib";

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";

import { createApiServer } from "../src/api.js";
import type { Config } from "../src/config.js";
import { SandboxManager } from "../src/manager.js";
import { createPreviewServer } from "../src/proxy.js";
import { RemotePreviewAuth } from "../src/remote-auth.js";
import { LocalDriver } from "./local-driver.js";

const TOKEN = "t".repeat(40);
const GAME = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const FRESH = "44444444-4444-4444-8444-444444444444";

let clock = Date.now();
const config: Config = {
  token: TOKEN,
  apiPort: 0,
  previewPublicPort: 0,
  image: "unused",
  runtime: "runc",
  memoryMb: 512,
  cpus: 1,
  pids: 64,
  idleMinutes: 15,
  maxSandboxes: 2,
  proxyContainer: "unused",
  snapshotsDir: mkdtempSync(path.join(tmpdir(), "snapshots-")),
  maxFileBytes: 64 * 1024,
  appOrigin: "http://app.test",
};
const driver = new LocalDriver(mkdtempSync(path.join(tmpdir(), "sandboxes-")));

async function viteReady(gameId: string, base: string) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const ok = await fetch(`http://127.0.0.1:${driver.upstream(gameId).port}${base}`).then(
      (r) => r.status === 200,
      () => false,
    );
    if (ok) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("vite did not start");
}

const manager = new SandboxManager(config, driver, () => clock, viteReady);
const api = createApiServer(manager, { token: TOKEN, maxFileBytes: config.maxFileBytes });
const preview = createPreviewServer(manager.previewAuth(), (id) => driver.upstream(id), { frameAncestors: config.appOrigin });
let apiUrl = "";
let previewUrl = "";

beforeAll(async () => {
  await new Promise<void>((r) => api.listen(0, "127.0.0.1", r));
  await new Promise<void>((r) => preview.listen(0, "127.0.0.1", r));
  apiUrl = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;
  previewUrl = `http://127.0.0.1:${(preview.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await driver.stopAll();
  api.close();
  preview.close();
});

afterEach(async () => {
  await manager.stopAll();
  await driver.removeWorkspace(GAME);
  await driver.removeWorkspace(OTHER);
  await driver.removeWorkspace(FRESH);
  rmSync(path.join(config.snapshotsDir, FRESH), { recursive: true, force: true });
});

function call(method: string, p: string, body?: unknown, token = TOKEN) {
  return fetch(`${apiUrl}${p}`, {
    method,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
}

function tarNames(tar: Buffer): string[] {
  const names: string[] = [];
  let offset = 0;
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((b) => b === 0)) break;
    const field = (start: number, length: number) => header.subarray(start, start + length).toString("utf8").replace(/\0.*$/s, "");
    const size = parseInt(field(124, 12).trim() || "0", 8);
    const prefix = field(345, 155);
    const name = prefix ? `${prefix}/${field(0, 100)}` : field(0, 100);
    if (header[156] === 48 || header[156] === 0) names.push(name);
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  return names;
}

describe("manager API", () => {
  it("requires the token and valid ids", async () => {
    expect((await call("GET", `/v1/sandboxes/${GAME}`, undefined, "wrong")).status).toBe(401);
    expect((await call("GET", `/v1/sandboxes/not-a-game`)).status).toBe(400);
    expect((await fetch(`${apiUrl}/healthz`)).status).toBe(200);
  });

  it("starts a sandbox and serves its preview through the proxy", async () => {
    const res = await call("POST", `/v1/sandboxes/${GAME}/start`, {});
    expect(res.status).toBe(200);
    const status = (await res.json()) as { running: boolean; previewPath: string };
    expect(status.running).toBe(true);
    expect(status.previewPath).toMatch(new RegExp(`^/p/${GAME}-[A-Za-z0-9_-]{24}/$`));

    const page = await fetch(`${previewUrl}${status.previewPath}`);
    expect(page.status).toBe(200);
    expect(page.headers.get("content-security-policy")).toBe("frame-ancestors http://app.test");
    expect(page.headers.get("set-cookie")).toBeNull();
    const html = await page.text();
    expect(html).toContain(`${status.previewPath}src/main.ts`);
    expect((await fetch(`${previewUrl}${status.previewPath}src/main.ts`)).status).toBe(200);

    const wrong = status.previewPath.replace(/-[A-Za-z0-9_-]{24}\//, `-${"x".repeat(24)}/`);
    expect((await fetch(`${previewUrl}${wrong}`)).status).toBe(404);
    expect((await fetch(`${previewUrl}/src/main.ts`)).status).toBe(404);
  });

  it("edits files and pushes the change over HMR", async () => {
    const { previewPath } = (await (await call("POST", `/v1/sandboxes/${GAME}/start`, {})).json()) as { previewPath: string };
    const files = (await (await call("GET", `/v1/sandboxes/${GAME}/files`)).json()) as { files: { path: string }[] };
    expect(files.files.map((f) => f.path)).toEqual(
      expect.arrayContaining(["index.html", "src/main.ts", "src/kit/palette.ts", "vite.config.ts", "package.json"]),
    );
    expect(files.files.some((f) => f.path.startsWith("node_modules"))).toBe(false);

    const ws = new WebSocket(`${previewUrl.replace("http", "ws")}${previewPath}`, "vite-hmr");
    const messages: string[] = [];
    ws.on("message", (m) => messages.push(m.toString()));
    await new Promise((resolve, reject) => {
      ws.once("open", resolve);
      ws.once("error", reject);
    });
    await fetch(`${previewUrl}${previewPath}`);

    const page = "<!doctype html><html><body><p>edited</p></body></html>\n";
    const write = await call("PUT", `/v1/sandboxes/${GAME}/files/index.html`, page);
    expect(write.status).toBe(200);
    const read = await call("GET", `/v1/sandboxes/${GAME}/files/index.html`);
    expect(await read.text()).toBe(page);

    const deadline = Date.now() + 15_000;
    while (!messages.some((m) => m.includes('"update"') || m.includes('"full-reload"')) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 200));
    }
    ws.close();
    expect(messages.some((m) => m.includes('"update"') || m.includes('"full-reload"'))).toBe(true);
  });

  it("rejects bad paths and oversized files", async () => {
    await call("POST", `/v1/sandboxes/${GAME}/start`, {});
    expect((await call("PUT", `/v1/sandboxes/${GAME}/files/..%2F..%2Fescape.txt`, "x")).status).toBe(400);
    expect((await call("PUT", `/v1/sandboxes/${GAME}/files/node_modules/x.js`, "x")).status).toBe(400);
    expect((await call("PUT", `/v1/sandboxes/${GAME}/files/big.txt`, "x".repeat(70 * 1024))).status).toBe(413);
    expect((await call("GET", `/v1/sandboxes/${GAME}/files/missing.ts`)).status).toBe(404);
  });

  it("snapshots on stop and restores into a fresh workspace with a new preview secret", async () => {
    const first = (await (await call("POST", `/v1/sandboxes/${GAME}/start`, {})).json()) as { previewPath: string };
    await call("PUT", `/v1/sandboxes/${GAME}/files/src/notes.txt`, "keep me");
    expect((await call("POST", `/v1/sandboxes/${GAME}/stop`, {})).status).toBe(200);
    expect(await manager.snapshots.exists(GAME)).toBe(true);
    expect((await fetch(`${previewUrl}${first.previewPath}`)).status).toBe(404);

    await driver.removeWorkspace(GAME);
    const second = (await (await call("POST", `/v1/sandboxes/${GAME}/start`, {})).json()) as { previewPath: string };
    expect(second.previewPath).not.toBe(first.previewPath);
    expect(await (await call("GET", `/v1/sandboxes/${GAME}/files/src/notes.txt`)).text()).toBe("keep me");

    const archive = await call("GET", `/v1/sandboxes/${GAME}/archive`);
    expect(archive.headers.get("content-type")).toBe("application/gzip");
    expect((await archive.arrayBuffer()).byteLength).toBeGreaterThan(100);
  });

  it("stops idle sandboxes and caps how many run at once", async () => {
    await call("POST", `/v1/sandboxes/${GAME}/start`, {});
    await call("POST", `/v1/sandboxes/${OTHER}/start`, {});
    const third = await call("POST", `/v1/sandboxes/33333333-3333-4333-8333-333333333333/start`, {});
    expect(third.status).toBe(503);

    clock += 10 * 60_000;
    manager.touch(OTHER);
    clock += 6 * 60_000;
    expect(await manager.reap()).toEqual([GAME]);
    expect(manager.status(GAME).running).toBe(false);
    expect(manager.status(OTHER).running).toBe(true);
    expect(await manager.snapshots.exists(GAME)).toBe(true);
  });

  it("builds the game for publishing inside the sandbox", async () => {
    expect((await call("POST", `/v1/sandboxes/${FRESH}/build`)).status).toBe(409);
    await call("POST", `/v1/sandboxes/${FRESH}/start`, {});
    const res = await call("POST", `/v1/sandboxes/${FRESH}/build`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/gzip");
    const names = tarNames(gunzipSync(Buffer.from(await res.arrayBuffer())));
    expect(names).toContain("index.html");
    expect(names.some((n) => /^assets\/index-[\w-]+\.js$/.test(n))).toBe(true);
    expect(names.every((n) => !n.startsWith("dist/") && !n.startsWith("/"))).toBe(true);

    const files = (await (await call("GET", `/v1/sandboxes/${FRESH}/files`)).json()) as { files: { path: string }[] };
    expect(files.files.some((f) => f.path.startsWith("dist/"))).toBe(false);
  }, 120_000);

  it("reports a broken build as a 422 with the compiler output", async () => {
    await call("POST", `/v1/sandboxes/${FRESH}/start`, {});
    await call("PUT", `/v1/sandboxes/${FRESH}/files/src/main.ts`, "import { nothing } from './missing-module';\nnothing();\n");
    const res = await call("POST", `/v1/sandboxes/${FRESH}/build`);
    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: string };
    expect(body.error).toMatch(/^The build failed/);
    expect(body.error).toContain("missing-module");
  }, 120_000);

  it("serves named snapshots and copies them to another game", async () => {
    await call("POST", `/v1/sandboxes/${FRESH}/start`, {});
    await call("PUT", `/v1/sandboxes/${FRESH}/files/src/notes.txt`, "version one");
    expect((await call("POST", `/v1/sandboxes/${FRESH}/snapshots`, { name: "v1" })).status).toBe(200);

    const snap = await call("GET", `/v1/sandboxes/${FRESH}/snapshots/v1`);
    expect(snap.status).toBe(200);
    expect(tarNames(gunzipSync(Buffer.from(await snap.arrayBuffer())))).toContain("src/notes.txt");
    expect((await call("GET", `/v1/sandboxes/${FRESH}/snapshots/v9`)).status).toBe(404);
    expect((await call("GET", `/v1/sandboxes/${FRESH}/snapshots/..%2Fx`)).status).toBe(400);

    const copy = await call("POST", "/v1/snapshots/copy", { from: FRESH, to: OTHER, names: ["v1", "v2"] });
    expect(await copy.json()).toEqual({ copied: true, names: ["v1"] });
    expect(await manager.snapshots.exists(OTHER, "v1")).toBe(true);
    expect((await call("POST", "/v1/snapshots/copy", { from: FRESH, to: OTHER, names: ["../x"] })).status).toBe(400);
  });

  it("destroys a game's sandbox, workspace and snapshots for good", async () => {
    await call("POST", `/v1/sandboxes/${FRESH}/start`, {});
    expect((await call("POST", `/v1/sandboxes/${FRESH}/stop`, { snapshot: false })).status).toBe(200);
    mkdirSync(path.join(config.snapshotsDir, FRESH), { recursive: true });
    writeFileSync(path.join(config.snapshotsDir, FRESH, "latest.tar.gz"), "saved");
    writeFileSync(path.join(config.snapshotsDir, FRESH, "v1.tar.gz"), "saved");
    expect(await manager.snapshots.exists(FRESH, "latest")).toBe(true);
    expect(await driver.hasWorkspace(FRESH)).toBe(true);

    const res = await call("DELETE", `/v1/sandboxes/${FRESH}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ destroyed: true });
    expect(manager.status(FRESH).running).toBe(false);
    expect(await manager.snapshots.exists(FRESH, "latest")).toBe(false);
    expect(await manager.snapshots.exists(FRESH, "v1")).toBe(false);
    expect(await driver.hasWorkspace(FRESH)).toBe(false);

    expect((await call("DELETE", `/v1/sandboxes/${FRESH}`)).status).toBe(200);
    expect((await call("DELETE", "/v1/sandboxes/not-a-game")).status).toBe(400);
    expect((await call("DELETE", `/v1/sandboxes/${FRESH}`, undefined, "x".repeat(40))).status).toBe(401);
  });

  it("destroys a running sandbox without snapshotting it first", async () => {
    const { previewPath } = (await (await call("POST", `/v1/sandboxes/${FRESH}/start`, {})).json()) as { previewPath: string };
    expect((await call("DELETE", `/v1/sandboxes/${FRESH}`)).status).toBe(200);
    expect(manager.status(FRESH).running).toBe(false);
    expect((await fetch(`${previewUrl}${previewPath}`)).status).toBe(404);
    expect(await manager.snapshots.exists(FRESH, "latest")).toBe(false);
    expect(await driver.hasWorkspace(FRESH)).toBe(false);
  });

  it("file operations need a running sandbox", async () => {
    expect((await call("GET", `/v1/sandboxes/${GAME}/files`)).status).toBe(409);
  });

  it("recovers running sandboxes after a manager restart", async () => {
    const { previewPath } = (await (await call("POST", `/v1/sandboxes/${GAME}/start`, {})).json()) as { previewPath: string };
    const restarted = new SandboxManager(config, driver, () => clock, viteReady);
    await restarted.recover();
    expect(restarted.status(GAME)).toMatchObject({ running: true, previewPath });
  });
});

describe("preview proxy in its own container", () => {
  it("checks links with the manager API and caches the answer", async () => {
    const { previewPath } = (await (await call("POST", `/v1/sandboxes/${GAME}/start`, {})).json()) as { previewPath: string };
    let calls = 0;
    const counting: typeof fetch = (input, init) => {
      calls++;
      return fetch(input, init);
    };
    const remote = createPreviewServer(new RemotePreviewAuth(apiUrl, TOKEN, counting), (id) => driver.upstream(id));
    await new Promise<void>((r) => remote.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${(remote.address() as AddressInfo).port}`;
    expect((await fetch(`${url}${previewPath}`)).status).toBe(200);
    expect((await fetch(`${url}${previewPath}src/main.ts`)).status).toBe(200);
    expect(calls).toBe(1);
    expect((await fetch(`${url}/p/${GAME}-${"z".repeat(24)}/`)).status).toBe(404);
    const bad = createPreviewServer(new RemotePreviewAuth(apiUrl, "wrong".repeat(8)), (id) => driver.upstream(id));
    await new Promise<void>((r) => bad.listen(0, "127.0.0.1", r));
    expect((await fetch(`http://127.0.0.1:${(bad.address() as AddressInfo).port}${previewPath}`)).status).toBe(404);
    remote.close();
    bad.close();
  });
});

describe("preview server", () => {
  it("returns 404 for upgrades without a valid link", async () => {
    const ws = new WebSocket(`${previewUrl.replace("http", "ws")}/p/${GAME}-${"y".repeat(24)}/`);
    const result = await new Promise<string>((resolve) => {
      ws.once("open", () => resolve("open"));
      ws.once("unexpected-response", (_req, res: http.IncomingMessage) => resolve(String(res.statusCode)));
      ws.once("error", () => resolve("error"));
    });
    expect(result === "404" || result === "error").toBe(true);
  });
});
