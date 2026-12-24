import { mkdtempSync } from "node:fs";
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

import { GET as stateRoute } from "@/app/api/games/[gameId]/ship/route";
import { GET as assetGet, POST as assetPost } from "@/app/api/games/[gameId]/ship/assets/route";
import { GET as buildRoute } from "@/app/api/games/[gameId]/ship/builds/[buildId]/route";
import { GET as buildFileRoute } from "@/app/api/games/[gameId]/ship/builds/[buildId]/[file]/route";
import { GET as featureRoute } from "@/app/api/games/[gameId]/ship/feature-graphic/route";
import { GET as iconRoute } from "@/app/api/games/[gameId]/ship/icon/route";
import { POST as keystoreRoute } from "@/app/api/games/[gameId]/ship/keystore/route";
import { GET as projectRoute } from "@/app/api/games/[gameId]/ship/project/[platform]/route";
import { GET as installRoute } from "@/app/install/[token]/app.apk/route";
import { db } from "@/lib/db";
import { gameBuilds, games, nativeBuilds } from "@/lib/db/schema";
import { createGameAction } from "@/lib/server/games/actions";
import { buildStorage, LocalDiskStorage, setBuildStorageForTests } from "@/lib/server/games/storage";
import { masterIcon } from "@/lib/server/ship/art";
import { getOrCreateProject, storeKeystore } from "@/lib/server/ship/projects";

import { readZip } from "./support/archives";
import { createGame, createUser } from "./support/factories";

beforeEach(() => {
  setBuildStorageForTests(new LocalDiskStorage(mkdtempSync(path.join(tmpdir(), "ship-routes-"))));
});
afterEach(() => {
  setBuildStorageForTests(null);
  clerk.userId = null;
});

const req = (url = "http://x/", init?: RequestInit) => new Request(url, init);

/** Owner user_a with a published, link-shared game (so "read" access alone must not be enough), one finished build, a key, a screenshot. */
async function fixture() {
  await createUser("user_a");
  await createUser("user_b");
  const game = await createGame("user_a", { visibility: "link", targets: ["web", "android", "ios"], currentVersion: 1 });
  const html = Buffer.from("<html><head></head><body>game</body></html>");
  const [build] = await db()
    .insert(gameBuilds)
    .values({ gameId: game.id, version: 1, contentKey: "k".repeat(24), files: [{ path: "index.html", size: html.length }], bytes: html.length })
    .returning();
  await buildStorage().put(`${game.id}/${build.id}/index.html`, html);
  await db().update(games).set({ publishedBuildId: build.id, publishedAt: new Date() }).where(eq(games.id, game.id));
  await getOrCreateProject("user_a", game.id);
  await storeKeystore("user_a", game.id, { p12: Buffer.from("P12").toString("base64"), password: "PasswordPassword1234", alias: "upload", sha256: null });
  await buildStorage().put(`ship/${game.id}/native/x/app-release.aab`, Buffer.from("AAB"));
  await buildStorage().put(`ship/${game.id}/native/x/app-release.apk`, Buffer.from("APK"));
  const [native] = await db()
    .insert(nativeBuilds)
    .values({
      gameId: game.id,
      ownerId: "user_a",
      status: "succeeded",
      gameVersion: 1,
      versionName: "1.0.0",
      versionCode: 1,
      packageId: "com.usera.floatingislands",
      log: "line one\nline two\n",
      aabKey: `ship/${game.id}/native/x/app-release.aab`,
      apkKey: `ship/${game.id}/native/x/app-release.apk`,
      installToken: "t".repeat(24),
    })
    .returning();
  const shot = await masterIcon("#334455");
  await buildStorage().put(`ship/${game.id}/screens/phone-1.jpg`, shot);
  const { appProjects } = await import("@/lib/db/schema");
  await db()
    .update(appProjects)
    .set({ screenshots: [{ device: "phone", key: `ship/${game.id}/screens/phone-1.jpg`, width: 1024, height: 1024, source: "captured" }] })
    .where(eq(appProjects.gameId, game.id));
  return { game, native, shotKey: `ship/${game.id}/screens/phone-1.jpg` };
}

type Call = (gameId: string, extra: { buildId: string; shotKey: string }) => Promise<Response>;

const routes: [string, Call][] = [
  ["GET ship state", (gameId) => stateRoute(req(), { params: Promise.resolve({ gameId }) })],
  ["GET icon", (gameId) => iconRoute(req("http://x/?size=512"), { params: Promise.resolve({ gameId }) })],
  ["GET feature graphic", (gameId) => featureRoute(req(), { params: Promise.resolve({ gameId }) })],
  ["GET screenshot", (gameId, x) => assetGet(req(`http://x/?key=${encodeURIComponent(x.shotKey)}`), { params: Promise.resolve({ gameId }) })],
  ["GET build progress", (gameId, x) => buildRoute(req("http://x/?since=5"), { params: Promise.resolve({ gameId, buildId: x.buildId }) })],
  ["GET AAB", (gameId, x) => buildFileRoute(req(), { params: Promise.resolve({ gameId, buildId: x.buildId, file: "app.aab" }) })],
  ["GET APK", (gameId, x) => buildFileRoute(req(), { params: Promise.resolve({ gameId, buildId: x.buildId, file: "app.apk" }) })],
  ["GET Android project", (gameId) => projectRoute(req(), { params: Promise.resolve({ gameId, platform: "android" }) })],
  ["GET Xcode project", (gameId) => projectRoute(req(), { params: Promise.resolve({ gameId, platform: "ios" }) })],
  ["GET web app (PWA)", (gameId) => projectRoute(req(), { params: Promise.resolve({ gameId, platform: "pwa" }) })],
  ["POST keystore backup", (gameId) => keystoreRoute(req("http://x/", { method: "POST" }), { params: Promise.resolve({ gameId }) })],
];

describe("ship routes: access control", () => {
  it.each(routes)("%s answers the owner, and 404 to other users and signed-out visitors", async (_name, call) => {
    const { game, native, shotKey } = await fixture();
    const extra = { buildId: native.id, shotKey };

    clerk.userId = null;
    expect((await call(game.id, extra)).status).toBe(404);
    clerk.userId = "user_b";
    expect((await call(game.id, extra)).status).toBe(404);
    clerk.userId = "user_a";
    const res = await call(game.id, extra);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    // Malformed ids are 404 too.
    expect((await call("not-a-uuid", extra)).status).toBe(404);
  });

  it("refuses uploads from anyone but the owner, and validates them", async () => {
    const { game } = await fixture();
    const form = () => {
      const f = new FormData();
      f.set("kind", "phone");
      f.set("file", new File([new Uint8Array(10)], "x.png", { type: "image/png" }));
      return f;
    };
    clerk.userId = null;
    expect((await assetPost(req("http://x/", { method: "POST", body: form() }), { params: Promise.resolve({ gameId: game.id }) })).status).toBe(404);
    clerk.userId = "user_b";
    expect((await assetPost(req("http://x/", { method: "POST", body: form() }), { params: Promise.resolve({ gameId: game.id }) })).status).toBe(404);
    clerk.userId = "user_a";
    const bad = await assetPost(req("http://x/", { method: "POST", body: form() }), { params: Promise.resolve({ gameId: game.id }) });
    expect(bad.status).toBe(400);
    const good = new FormData();
    good.set("kind", "phone");
    const sharp = (await import("sharp")).default;
    const png = await sharp({ create: { width: 1080, height: 1920, channels: 4, background: { r: 10, g: 20, b: 30, alpha: 0.5 } } }).png().toBuffer();
    good.set("file", new File([new Uint8Array(png)], "shot.png", { type: "image/png" }));
    const ok = await assetPost(req("http://x/", { method: "POST", body: good }), { params: Promise.resolve({ gameId: game.id }) });
    expect(ok.status).toBe(200);
    const state = await ok.json();
    expect(state.project.screenshots.filter((s: { source: string }) => s.source === "uploaded")).toHaveLength(1);
  });

  it("never leaks storage keys, keystore material or credentials in the state", async () => {
    const { game } = await fixture();
    clerk.userId = "user_a";
    const body = await (await stateRoute(req(), { params: Promise.resolve({ gameId: game.id }) })).text();
    expect(body).not.toContain("PasswordPassword1234");
    expect(body).not.toContain("keystoreCiphertext");
    expect(body).not.toMatch(/"(aab|apk)Key"/);
    const state = JSON.parse(body);
    expect(state.project.hasKeystore).toBe(true);
    expect(state.builds[0].installUrl).toMatch(/\/install\/t{24}$/);
    expect(state.stores.google_play.checklist.length).toBeGreaterThan(5);
  });

  it("streams the build log from an offset", async () => {
    const { game, native } = await fixture();
    clerk.userId = "user_a";
    const body = await (await buildRoute(req("http://x/?since=9"), { params: Promise.resolve({ gameId: game.id, buildId: native.id }) })).json();
    expect(body).toMatchObject({ log: "line two\n", logLength: 18, reset: false });
  });

  it("serves a complete Android Studio project without signing secrets", async () => {
    const { game } = await fixture();
    clerk.userId = "user_a";
    const res = await projectRoute(req(), { params: Promise.resolve({ gameId: game.id, platform: "android" }) });
    const files = readZip(Buffer.from(await res.arrayBuffer()));
    const names = files.map((f) => f.name);
    expect(names.some((n) => n.endsWith("/android/app/build.gradle"))).toBe(true);
    expect(names.some((n) => n.endsWith("/www/index.html"))).toBe(true);
    expect(names.some((n) => /keystore\.properties|upload\.p12/.test(n))).toBe(false);
    expect((await projectRoute(req(), { params: Promise.resolve({ gameId: game.id, platform: "windows" }) })).status).toBe(404);
  });

  it("serves the keystore backup only by POST and marks it backed up", async () => {
    const { game } = await fixture();
    clerk.userId = "user_a";
    const res = await keystoreRoute(req("http://x/", { method: "POST" }), { params: Promise.resolve({ gameId: game.id }) });
    const files = readZip(Buffer.from(await res.arrayBuffer()));
    expect(files.find((f) => f.name.endsWith("upload.p12"))?.data.toString()).toBe("P12");
    expect(files.find((f) => f.name.endsWith("README.txt"))?.data.toString()).toContain("PasswordPassword1234");
    const state = await (await stateRoute(req(), { params: Promise.resolve({ gameId: game.id }) })).json();
    expect(state.project.keystoreBackedUpAt).toBeTruthy();
  });
});

describe("install link (QR code)", () => {
  it("serves the APK by token only while the game lives", async () => {
    const { game } = await fixture();
    const res = await installRoute(req(), { params: Promise.resolve({ token: "t".repeat(24) }) });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/vnd.android.package-archive");
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe("APK");
    expect((await installRoute(req(), { params: Promise.resolve({ token: "u".repeat(24) }) })).status).toBe(404);
    expect((await installRoute(req(), { params: Promise.resolve({ token: "../etc" }) })).status).toBe(404);
    await db().update(games).set({ deletedAt: new Date() }).where(eq(games.id, game.id));
    expect((await installRoute(req(), { params: Promise.resolve({ token: "t".repeat(24) }) })).status).toBe(404);
  });
});

describe("composer platforms", () => {
  it("creates the game with where it will be played", async () => {
    await createUser("user_a");
    clerk.userId = "user_a";
    const create = createGameAction;
    const result = await create("A tiny racer", undefined, { targets: ["android", "web"], orientation: "portrait" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const [row] = await db().select().from(games).where(eq(games.id, result.data.id));
    expect(row).toMatchObject({ targets: ["web", "android"], orientation: "portrait" });
    const invalid = await create("x", undefined, { targets: [] as never, orientation: "portrait" });
    expect(invalid).toEqual({ ok: false, error: "Pick at least one place to play" });
  });
});
