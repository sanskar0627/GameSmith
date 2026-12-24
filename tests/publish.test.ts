import { mkdtempSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const clerk = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("@clerk/nextjs/server", () => ({
  auth: async () => ({ userId: clerk.userId, orgId: null, redirectToSignIn: () => {} }),
  currentUser: async () => null,
}));
vi.mock("next/cache", () => ({ refresh: vi.fn(), revalidatePath: vi.fn() }));

import { GET as downloadRoute } from "@/app/api/games/[gameId]/download/route";
import { DELETE as unpublishRoute, GET as infoRoute, POST as publishRoute } from "@/app/api/games/[gameId]/publish/route";
import { GET as contentRoute } from "@/app/play/[gameId]/b/[key]/[[...path]]/route";
import { db } from "@/lib/db";
import { agentRuns, gameBuilds, games, users } from "@/lib/db/schema";
import { setVisibilityAction } from "@/lib/server/games/actions";
import { contentHeaders, STORAGE_SHIM, withStorageShim } from "@/lib/server/games/content";
import { contentPath, playableGame, publishGame } from "@/lib/server/games/publish";
import { assertKey, LocalDiskStorage, setBuildStorageForTests } from "@/lib/server/games/storage";
import { SandboxClient } from "@/lib/server/sandbox/client";
import { setSandboxClientForTests } from "@/lib/server/sandbox/service";

import { readZip } from "./support/archives";
import { fakeManager, type FakeManager } from "./support/fake-manager";
import { createGame, createUser } from "./support/factories";

let manager: FakeManager;
let storageDir: string;

beforeEach(() => {
  manager = fakeManager();
  setSandboxClientForTests(new SandboxClient("http://manager:4100", "manager-token", manager.fetchImpl));
  storageDir = mkdtempSync(path.join(tmpdir(), "published-"));
  setBuildStorageForTests(new LocalDiskStorage(storageDir));
});
afterEach(() => {
  setSandboxClientForTests(null);
  setBuildStorageForTests(null);
  clerk.userId = null;
});

const ctx = (gameId: string) => ({ params: Promise.resolve({ gameId }) });
const req = (method = "GET") => new Request("http://x", { method });

async function ownGame(fields: Partial<typeof games.$inferInsert> = {}) {
  await createUser("user_a");
  await createUser("user_b");
  const game = await createGame("user_a", { title: "Floating Islands", currentVersion: 2, status: "ready", ...fields });
  clerk.userId = "user_a";
  return game;
}

/** Fetches a published file the way the play page's iframe does: no cookies, just the URL. */
async function content(src: string, file?: string) {
  const m = /^\/play\/([^/]+)\/b\/([^/]+)\/(.*)$/.exec(src)!;
  const rest = file ?? m[3]!;
  return contentRoute(new Request(`http://x${src}`), {
    params: Promise.resolve({ gameId: m[1]!, key: m[2]!, path: rest ? rest.split("/") : undefined }),
  });
}

async function src(gameId: string, viewer: string | null = "user_a") {
  return (await playableGame(gameId, viewer))?.build?.src ?? null;
}

describe("publishing", () => {
  it("builds in the sandbox, stores the files and serves them without a sandbox", async () => {
    const game = await ownGame();
    expect(await (await infoRoute(req(), ctx(game.id))).json()).toMatchObject({ published: false, version: null, currentVersion: 2 });

    const res = await publishRoute(req("POST"), ctx(game.id));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ published: true, version: 2, files: 3, playPath: `/play/${game.id}` });
    expect(manager.calls).toContain(`POST /v1/sandboxes/${game.id}/build`);

    const url = await src(game.id);
    expect(url).toMatch(new RegExp(`^/play/${game.id}/b/[A-Za-z0-9_-]{24}/index.html$`));

    // The sandbox goes to sleep; the published game still plays.
    manager.state.running = false;
    manager.calls.length = 0;
    const page = await content(url!);
    expect(page.status).toBe(200);
    expect(page.headers.get("content-type")).toBe("text/html; charset=utf-8");
    const html = await page.text();
    expect(html).toContain("./assets/index-abc123.js");
    // Storage is made safe before any game script runs (opaque origin).
    expect(html).toContain(STORAGE_SHIM);
    expect(html.indexOf(STORAGE_SHIM)).toBeLessThan(html.indexOf("./assets/index-abc123.js"));
    expect(Number(page.headers.get("content-length"))).toBe(new TextEncoder().encode(html).byteLength);
    const script = await content(url!, "assets/index-abc123.js");
    expect(await script.text()).toBe("/* built */ start()");
    expect(script.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect((await content(url!, "assets/sprite.png")).headers.get("content-type")).toBe("image/png");
    expect(manager.calls).toEqual([]);
  });

  it("serves game files with strict, cookie-free headers", async () => {
    const game = await ownGame();
    await publishGame("user_a", game.id);
    const page = await content((await src(game.id))!);
    const csp = page.headers.get("content-security-policy")!;
    expect(csp).toContain("sandbox allow-scripts allow-pointer-lock");
    expect(csp).not.toContain("allow-same-origin");
    expect(csp).toContain("default-src 'self' data: blob:");
    expect(csp).toContain("connect-src 'self' data: blob:");
    expect(csp).toContain("frame-ancestors 'self' http://localhost:3000");
    expect(page.headers.get("set-cookie")).toBeNull();
    expect(page.headers.get("x-content-type-options")).toBe("nosniff");
    expect(page.headers.get("referrer-policy")).toBe("no-referrer");
    expect(page.headers.get("access-control-allow-origin")).toBe("*");
    expect(page.headers.get("cache-control")).toBe("no-cache");
    expect(contentHeaders("model.glb", "https://app")["content-type"]).toBe("model/gltf-binary");
  });

  it("answers 404 for wrong keys, unknown files and path tricks", async () => {
    const game = await ownGame();
    await publishGame("user_a", game.id);
    const url = (await src(game.id))!;
    expect((await content(url.replace(/\/b\/[^/]+\//, `/b/${"x".repeat(24)}/`))).status).toBe(404);
    expect((await content(url.replace(game.id, "00000000-0000-4000-8000-000000000000"))).status).toBe(404);
    expect((await content(url, "nope.js")).status).toBe(404);
    expect((await content(url, "../../../etc/passwd")).status).toBe(404);
    expect(contentPath(["assets", ".."])).toBeNull();
    expect(contentPath(["a\\b"])).toBeNull();
    expect(contentPath(undefined)).toBe("index.html");
  });

  it("republishes as a new build, keeps a few, and the old link stops working", async () => {
    const game = await ownGame();
    await publishGame("user_a", game.id);
    const first = (await src(game.id))!;
    manager.state.files.set("src/main.ts", "v3()");
    await db().update(games).set({ currentVersion: 3 }).where(eq(games.id, game.id));
    const info = await publishGame("user_a", game.id);
    expect(info.version).toBe(3);
    const second = (await src(game.id))!;
    expect(second).not.toBe(first);
    expect((await content(first)).status).toBe(404);
    expect(await (await content(second, "assets/index-abc123.js")).text()).toBe("/* built */ v3()");

    await publishGame("user_a", game.id);
    await publishGame("user_a", game.id);
    const builds = await db().select().from(gameBuilds).where(eq(gameBuilds.gameId, game.id));
    expect(builds).toHaveLength(3);
    const [row] = await db().select().from(games).where(eq(games.id, game.id));
    expect(builds.map((b) => b.id)).toContain(row.publishedBuildId);
  });

  it("reports a broken build and stores nothing", async () => {
    const game = await ownGame();
    manager.state.buildError = "The build failed:\nsrc/main.ts: Unexpected token";
    const res = await publishRoute(req("POST"), ctx(game.id));
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: "The build failed:\nsrc/main.ts: Unexpected token" });
    expect(await db().select().from(gameBuilds)).toHaveLength(0);
    expect(existsSync(path.join(storageDir, game.id))).toBe(false);
  });

  it("is refused while the agent is working", async () => {
    const game = await ownGame();
    await db()
      .insert(agentRuns)
      .values({ gameId: game.id, userId: "user_a", modelId: "anthropic/claude-sonnet-5-5", provider: "anthropic", billingMode: "byok" });
    const res = await publishRoute(req("POST"), ctx(game.id));
    expect(res.status).toBe(409);
    expect(manager.calls.some((c) => c.endsWith("/build"))).toBe(false);
  });

  it("is owner only", async () => {
    const game = await ownGame({ visibility: "link" });
    clerk.userId = "user_b";
    expect((await publishRoute(req("POST"), ctx(game.id))).status).toBe(404);
    expect((await infoRoute(req(), ctx(game.id))).status).toBe(404);
    expect((await unpublishRoute(req("DELETE"), ctx(game.id))).status).toBe(404);
    expect((await downloadRoute(new Request("http://x?kind=build"), ctx(game.id))).status).toBe(404);
    clerk.userId = null;
    expect((await publishRoute(req("POST"), ctx(game.id))).status).toBe(401);
    expect((await infoRoute(req(), ctx(game.id))).status).toBe(401);
    expect((await unpublishRoute(req("DELETE"), ctx(game.id))).status).toBe(401);
    expect(manager.calls).toEqual([]);
  });

  it("unpublishing takes the game off /play and deletes its files", async () => {
    const game = await ownGame({ visibility: "link" });
    await publishGame("user_a", game.id);
    const url = (await src(game.id))!;
    const res = await unpublishRoute(req("DELETE"), ctx(game.id));
    expect(await res.json()).toMatchObject({ published: false });
    expect((await content(url)).status).toBe(404);
    expect(await playableGame(game.id, null)).toMatchObject({ build: null });
    expect(existsSync(path.join(storageDir, game.id))).toBe(false);
  });
});

describe("storage shim", () => {
  it("goes first in <head>, once", () => {
    expect(withStorageShim('<html><head lang="x"><script src="a.js"></script></head></html>')).toBe(
      `<html><head lang="x">${STORAGE_SHIM}<script src="a.js"></script></head></html>`,
    );
    expect(withStorageShim(withStorageShim("<head></head>"))).toBe(`<head>${STORAGE_SHIM}</head>`);
    expect(withStorageShim("<p>no head</p>")).toBe(`${STORAGE_SHIM}<p>no head</p>`);
  });

  it("replaces a blocked localStorage with one in memory", () => {
    const win: Record<string, unknown> = {};
    Object.defineProperty(win, "localStorage", { configurable: true, get: () => { throw new Error("SecurityError"); } });
    Object.defineProperty(win, "sessionStorage", { configurable: true, get: () => { throw new Error("SecurityError"); } });
    const body = STORAGE_SHIM.replace(/^<script>|<\/script>$/g, "");
    new Function("window", body)(win);
    const ls = win.localStorage as Storage;
    ls.setItem("best", "9");
    expect(ls.getItem("best")).toBe("9");
    expect(ls.length).toBe(1);
    expect(ls.getItem("nope")).toBeNull();
    ls.clear();
    expect(ls.length).toBe(0);
  });
});

describe("who can play", () => {
  it("follows visibility: private is owner only, link and public are for everyone", async () => {
    const game = await ownGame();
    await publishGame("user_a", game.id);
    expect(await src(game.id, "user_a")).not.toBeNull();
    expect(await playableGame(game.id, "user_b")).toBeNull();
    expect(await playableGame(game.id, null)).toBeNull();

    for (const visibility of ["link", "public"] as const) {
      expect((await setVisibilityAction(game.id, visibility)).ok).toBe(true);
      expect(await playableGame(game.id, null)).toMatchObject({ visibility, isOwner: false, build: { version: 2 } });
      expect(await playableGame(game.id, "user_b")).toMatchObject({ visibility });
    }
  });

  it("going private rotates the content key, so shared file links stop working", async () => {
    const game = await ownGame({ visibility: "link" });
    await publishGame("user_a", game.id);
    const shared = (await src(game.id, null))!;
    expect((await content(shared)).status).toBe(200);
    expect((await setVisibilityAction(game.id, "private")).ok).toBe(true);
    expect((await content(shared)).status).toBe(404);
    const owners = (await src(game.id, "user_a"))!;
    expect(owners).not.toBe(shared);
    expect((await content(owners)).status).toBe(200);
  });

  it("deleted games and deleted accounts stop serving", async () => {
    const game = await ownGame({ visibility: "link" });
    await publishGame("user_a", game.id);
    const url = (await src(game.id, null))!;
    await db().update(users).set({ deletedAt: new Date() }).where(eq(users.id, "user_a"));
    expect((await content(url)).status).toBe(404);
    expect(await playableGame(game.id, null)).toBeNull();
    await db().update(users).set({ deletedAt: null }).where(eq(users.id, "user_a"));
    await db().update(games).set({ deletedAt: new Date() }).where(eq(games.id, game.id));
    expect((await content(url)).status).toBe(404);
  });
});

describe("downloading a playable build", () => {
  it("zips a fresh build with a README, ready for any static host", async () => {
    const game = await ownGame();
    const res = await downloadRoute(new Request("http://x?kind=build"), ctx(game.id));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="floating-islands-playable.zip"');
    const entries = readZip(Buffer.from(await res.arrayBuffer()));
    expect(entries.map((e) => e.name).sort()).toEqual([
      "floating-islands-playable/",
      "floating-islands-playable/README.txt",
      "floating-islands-playable/assets/index-abc123.js",
      "floating-islands-playable/assets/sprite.png",
      "floating-islands-playable/index.html",
    ]);
    // Nothing gets published by a download.
    expect(await db().select().from(gameBuilds)).toHaveLength(0);
  });
});

describe("build storage", () => {
  it("keeps every key inside its folder", async () => {
    for (const bad of ["../x", "a/../../x", "/abs", "a//b", "a\\b", "a/./b", "", "a\u0000b"]) {
      expect(() => assertKey(bad), bad).toThrow(RangeError);
    }
    expect(assertKey("g/b/assets/a b.js")).toBe("g/b/assets/a b.js");
    const store = new LocalDiskStorage(storageDir);
    await store.put("g/b/assets/x.js", new TextEncoder().encode("hi"));
    expect(new TextDecoder().decode((await store.get("g/b/assets/x.js"))!)).toBe("hi");
    expect(await store.get("g/b/missing.js")).toBeNull();
    expect(await store.get("g/b/assets")).toBeNull();
    await store.deletePrefix("g/b");
    expect(await store.get("g/b/assets/x.js")).toBeNull();
    await expect(store.put("../escape", new Uint8Array())).rejects.toThrow(RangeError);
  });
});
