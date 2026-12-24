import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { gunzipSync } from "node:zlib";

import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const clerk = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("@clerk/nextjs/server", () => ({
  auth: async () => ({ userId: clerk.userId, orgId: null, redirectToSignIn: () => {} }),
  currentUser: async () => null,
}));

import { db } from "@/lib/db";
import { appProjects, gameBuilds, games, messages, nativeBuilds, storeConnections } from "@/lib/db/schema";
import { LocalDiskStorage, setBuildStorageForTests, buildStorage } from "@/lib/server/games/storage";
import { readTar } from "@/lib/server/sandbox/archive";
import { connectGooglePlay, openConnection, listConnections } from "@/lib/server/ship/connections";
import { executeAndroidBuild, setShipRuntimeForTests, startAndroidBuild, sweepStaleBuilds } from "@/lib/server/ship/jobs";
import { writeTarGz } from "@/lib/server/sandbox/archive";
import { androidEntries, iosEntries, nativeIndexHtml, projectDownloadEntries } from "@/lib/server/ship/native-project";
import { policyBySlug, policySections } from "@/lib/server/ship/privacy";
import {
  bumpVersion,
  draftListing,
  getOrCreateProject,
  keystoreBackup,
  keystoreContext,
  openKeystore,
  saveIdentity,
  saveListing,
  savePlatforms,
  storeKeystore,
} from "@/lib/server/ship/projects";
import { uploadLatestToPlay } from "@/lib/server/ship/releases";
import { masterIcon } from "@/lib/server/ship/art";
import { open as openSealed } from "@/lib/crypto/keyring";
import { keyring } from "@/lib/server/keys";

import { createGame, createUser } from "./support/factories";

let storageDir: string;

beforeEach(() => {
  storageDir = mkdtempSync(path.join(tmpdir(), "ship-"));
  setBuildStorageForTests(new LocalDiskStorage(storageDir));
});
afterEach(() => {
  setBuildStorageForTests(null);
  setShipRuntimeForTests(null);
  clerk.userId = null;
});

const INDEX = `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1.0" /><title>Game</title></head><body><script type="module" src="./assets/index.js"></script></body></html>`;

/** A game with a published build in storage. */
async function publishedGame(ownerId: string, fields: Partial<typeof games.$inferInsert> = {}) {
  const game = await createGame(ownerId, { targets: ["web", "android"], orientation: "landscape", currentVersion: 2, ...fields });
  const files = [
    { path: "index.html", data: Buffer.from(INDEX) },
    { path: "assets/index.js", data: Buffer.from("console.log('play')") },
  ];
  const [build] = await db()
    .insert(gameBuilds)
    .values({ gameId: game.id, version: 2, contentKey: `key${game.id.replace(/-/g, "")}`.slice(0, 40), files: files.map((f) => ({ path: f.path, size: f.data.length })), bytes: 100 })
    .returning();
  for (const f of files) await buildStorage().put(`${game.id}/${build.id}/${f.path}`, f.data);
  await db().update(games).set({ publishedBuildId: build.id, publishedAt: new Date() }).where(eq(games.id, game.id));
  return { game, build };
}

describe("ship project", () => {
  it("is created on first visit with a valid, unique app id and copy drafted from the approved brief", async () => {
    await createUser("user_a", { name: "Sanskar Shukla", email: "s@example.com" });
    const game = await createGame("user_a", { title: "Islands", pitch: "Hop islands" });
    await db().insert(messages).values({
      gameId: game.id,
      role: "assistant",
      parts: [
        {
          type: "brief",
          status: "approved",
          brief: { title: "Sky Runner", pitch: "Run across floating islands before sunset.", loop: "Run and jump", goal: "Reach the lighthouse", challenge: "Gaps", controls: [{ keys: ["Left thumb"], action: "Move" }], world: "Islands", style: "Low poly", feel: "Breezy" },
        },
      ],
    });
    const project = await getOrCreateProject("user_a", game.id);
    expect(project.packageId).toBe("com.sanskarshukla.skyrunner");
    expect(project.appName).toBe("Sky Runner");
    expect(project.listing).toMatchObject({ title: "Sky Runner", contactEmail: "s@example.com", drafted: true, category: "Adventure" });
    expect(project.listing.fullDescription).toContain("CONTROLS\n• Left thumb: Move");
    expect(project.privacySlug).toMatch(/^[A-Za-z0-9_-]{16}$/);
    // Second game with the same name gets a different id.
    const twin = await createGame("user_a", { title: "Sky Runner" });
    expect((await getOrCreateProject("user_a", twin.id)).packageId).toBe("com.sanskarshukla.skyrunner2");
    // Idempotent.
    expect((await getOrCreateProject("user_a", game.id)).privacySlug).toBe(project.privacySlug);
  });

  it("is invisible to anyone but the owner", async () => {
    await createUser("user_a");
    await createUser("user_b");
    const game = await createGame("user_a", { visibility: "link" });
    await expect(getOrCreateProject("user_b", game.id)).rejects.toThrow("Game not found");
    await expect(getOrCreateProject("user_a", "not-a-uuid")).rejects.toThrow("Game not found");
  });

  it("validates the app id, keeps it unique per owner, and locks it after the first build", async () => {
    await createUser("user_a");
    await createUser("user_b");
    const a = await createGame("user_a");
    const b = await createGame("user_a");
    const other = await createGame("user_b");
    const base = { appName: "Sky", versionName: "1.0.0", brandColor: "#223344" };
    await saveIdentity("user_a", a.id, { ...base, packageId: "com.me.sky" });
    await expect(saveIdentity("user_a", a.id, { ...base, packageId: "com.new.sky" })).rejects.toThrow(/reserved word/);
    await expect(saveIdentity("user_a", b.id, { ...base, packageId: "com.me.sky" })).rejects.toThrow(/already uses this app id/);
    // Another owner may use the same id (Play enforces global uniqueness at app creation).
    await expect(saveIdentity("user_b", other.id, { ...base, packageId: "com.me.sky" })).resolves.toMatchObject({ packageId: "com.me.sky" });
    await db().update(appProjects).set({ lastBuiltCode: 1 }).where(eq(appProjects.gameId, a.id));
    await expect(saveIdentity("user_a", a.id, { ...base, packageId: "com.me.sky2" })).rejects.toThrow(/can't change after the first build/);
    await expect(saveIdentity("user_a", a.id, { ...base, packageId: "com.me.sky", versionName: "one" })).rejects.toThrow(/version like/);
  });

  it("bumps the version name and moves the build number past the last build", async () => {
    await createUser("user_a");
    const game = await createGame("user_a");
    await getOrCreateProject("user_a", game.id);
    await db().update(appProjects).set({ versionCode: 3, lastBuiltCode: 3, versionName: "1.2.0" }).where(eq(appProjects.gameId, game.id));
    const bumped = await bumpVersion("user_a", game.id, "minor");
    expect(bumped).toMatchObject({ versionName: "1.3.0", versionCode: 4 });
  });

  it("saves platforms on the game (they shape what Smith builds)", async () => {
    await createUser("user_a");
    const game = await createGame("user_a");
    expect(game.targets).toEqual(["web"]);
    await savePlatforms("user_a", game.id, { targets: ["ios", "web", "ios"], orientation: "portrait" });
    const [row] = await db().select().from(games).where(eq(games.id, game.id));
    expect(row).toMatchObject({ targets: ["web", "ios"], orientation: "portrait" });
  });

  it("keeps listing copy marked drafted only until the owner changes it", async () => {
    await createUser("user_a");
    const game = await createGame("user_a", { pitch: "A cozy farm on a turtle that sleeps through storms and dreams." });
    const project = await getOrCreateProject("user_a", game.id);
    const { drafted: _d, ...listing } = project.listing;
    void _d;
    const rating = project.contentRating;
    const fixed = { ...listing, contactEmail: "me@example.com", fullDescription: `${listing.fullDescription} More words here for length.` };
    const saved = await saveListing("user_a", game.id, { listing: fixed, contentRating: rating });
    expect(saved.listing.drafted).toBe(false);
    expect(saved.completedSteps).toContain("listing");
    await expect(saveListing("user_a", game.id, { listing: { ...fixed, title: "x".repeat(31) }, contentRating: rating })).rejects.toThrow(/30 characters/);
  });
});

describe("upload keystore", () => {
  it("is sealed with AAD bound to owner and game, never overwritten, and backed up on request", async () => {
    await createUser("user_a");
    const game = await createGame("user_a");
    const other = await createGame("user_a");
    await getOrCreateProject("user_a", game.id);
    const secret = { p12: Buffer.from("PKCS12-BYTES").toString("base64"), password: "SuperSecretPassword123", alias: "upload", sha256: "AB:CD" };
    const row = await storeKeystore("user_a", game.id, secret);
    expect(row?.keystoreCiphertext).toBeTruthy();
    const raw = JSON.stringify(row);
    expect(raw).not.toContain("SuperSecretPassword123");
    expect(raw).not.toContain(secret.p12);
    expect(openKeystore(row!)).toEqual({ p12: secret.p12, password: secret.password, alias: "upload" });
    // The same ciphertext under another game's context does not open.
    const sealed = { ciphertext: row!.keystoreCiphertext!, iv: row!.keystoreIv!, tag: row!.keystoreTag!, keyVersion: row!.keystoreKeyVersion! };
    expect(() => openSealed(keyring(), sealed, keystoreContext("user_a", other.id))).toThrow("could not be decrypted");
    // A second key never replaces the first.
    expect(await storeKeystore("user_a", game.id, { ...secret, password: "AnotherPassword4567" })).toBeNull();
    const { keystore } = await keystoreBackup("user_a", game.id);
    expect(keystore.password).toBe("SuperSecretPassword123");
    const [after] = await db().select().from(appProjects).where(eq(appProjects.gameId, game.id));
    expect(after.keystoreBackedUpAt).toBeInstanceOf(Date);
  });
});

describe("native projects", () => {
  const config = { appName: "Sky & Sea", packageId: "com.me.skysea", iosBundleId: "com.me.skysea", versionName: "1.2.0", versionCode: 7, orientation: "landscape" as const, brandColor: "#123456" };
  const web = [
    { path: "index.html", data: Buffer.from(INDEX) },
    { path: "assets/index.js", data: Buffer.from("x") },
  ];

  it("fills the Android template: id, version, orientation, game category, no permissions, icons, web assets", async () => {
    const icon = await masterIcon("#123456");
    const entries = await androidEntries({ config, web, icon });
    const text = (p: string) => entries.find((e) => e.path === p)?.data.toString("utf8") ?? "";
    expect(text("android/app/build.gradle")).toMatch(/applicationId "com\.me\.skysea"[\s\S]*versionCode 7[\s\S]*versionName "1\.2\.0"/);
    expect(text("android/app/build.gradle")).toContain('namespace = "com.me.skysea"');
    const manifest = text("android/app/src/main/AndroidManifest.xml");
    expect(manifest).toContain('android:appCategory="game"');
    expect(manifest).toContain('android:screenOrientation="sensorLandscape"');
    expect(manifest).not.toContain("uses-permission");
    expect(text("android/app/src/main/java/com/me/skysea/MainActivity.java")).toContain("package com.me.skysea;");
    expect(entries.some((e) => e.path.includes("com/gamesmith/template"))).toBe(false);
    expect(text("android/app/src/main/res/values/strings.xml")).toContain("<string name=\"app_name\">Sky &amp; Sea</string>");
    expect(text("android/app/src/main/res/values/ic_launcher_background.xml")).toContain("#123456");
    expect(JSON.parse(text("android/app/src/main/assets/capacitor.config.json"))).toMatchObject({ appId: "com.me.skysea", appName: "Sky & Sea", webDir: "www" });
    expect(text("android/app/src/main/assets/public/index.html")).toContain("viewport-fit=cover");
    expect(entries.find((e) => e.path === "android/gradlew")?.mode).toBe(0o755);
    expect(entries.filter((e) => /mipmap-[a-z]+\/ic_launcher(_round|_foreground)?\.png$/.test(e.path))).toHaveLength(15);
    expect(entries.some((e) => e.path.includes("keystore"))).toBe(false);
  });

  it("fills the iOS template: bundle id, versions, orientations, hidden status bar, full screen", async () => {
    const icon = await masterIcon("#123456");
    const entries = await iosEntries({ config: { ...config, orientation: "portrait" }, web, icon });
    const text = (p: string) => entries.find((e) => e.path === p)?.data.toString("utf8") ?? "";
    const pbx = text("ios/App/App.xcodeproj/project.pbxproj");
    expect(pbx).toContain("PRODUCT_BUNDLE_IDENTIFIER = com.me.skysea;");
    expect(pbx).toContain("MARKETING_VERSION = 1.2.0;");
    expect(pbx).toContain("CURRENT_PROJECT_VERSION = 7;");
    expect(pbx).not.toContain("com.gamesmith.template");
    const plist = text("ios/App/App/Info.plist");
    expect(plist).toMatch(/<key>UISupportedInterfaceOrientations<\/key>\s*<array>\s*<string>UIInterfaceOrientationPortrait<\/string>\s*<\/array>/);
    expect(plist).toContain("<key>UIStatusBarHidden</key>\n\t<true/>");
    expect(plist).toContain("<key>UIRequiresFullScreen</key>");
    expect(plist).toContain("<key>ITSAppUsesNonExemptEncryption</key>\n\t<false/>");
    expect(entries.some((e) => e.path === "ios/App/App/public/index.html")).toBe(true);
  });

  it("downloads carry README, workflow and www but never signing secrets", async () => {
    const icon = await masterIcon("#123456");
    const ios = await projectDownloadEntries("ios", { config, web, icon });
    expect(ios.map((e) => e.path)).toEqual(expect.arrayContaining(["package.json", "capacitor.config.json", "README.md", "www/index.html", ".github/workflows/ios-testflight.yml", "ios/ExportOptions.plist"]));
    const workflow = ios.find((e) => e.path === ".github/workflows/ios-testflight.yml")!.data.toString();
    expect(workflow).toContain("runs-on: macos-latest");
    expect(workflow).toContain("secrets.ASC_KEY_P8");
    expect(workflow).toContain("-allowProvisioningUpdates");
    const android = await projectDownloadEntries("android", { config, web, icon });
    expect(android.some((e) => /keystore\.properties|\.p12$/.test(e.path))).toBe(false);
  });

  it("writes tar.gz the builder can read, including long paths and modes", () => {
    const long = `android/app/src/main/java/${"a".repeat(60)}/${"b".repeat(60)}/MainActivity.java`;
    const tar = gunzipSync(writeTarGz([
      { path: "android/gradlew", dir: false, data: Buffer.from("#!/bin/sh"), mtime: new Date(), mode: 0o755 },
      { path: long, dir: false, data: Buffer.from("class"), mtime: new Date() },
    ]));
    const entries = readTar(tar);
    expect(entries.map((e) => e.path)).toEqual(["android/gradlew", long]);
    expect(entries[1].data.toString()).toBe("class");
  });

  it("adds a notch-aware viewport to the game page", () => {
    expect(nativeIndexHtml("<html><head><title>x</title></head></html>")).toContain('viewport-fit=cover" />');
    expect(nativeIndexHtml(INDEX).match(/name="viewport"/g)).toHaveLength(1);
  });
});

/** A scripted builder service: keygen + an NDJSON build stream. Records what it was sent. */
function fakeBuilder(options: { fail?: string } = {}) {
  const sent: { keygen: unknown[]; archives: Buffer[] } = { keygen: [], archives: [] };
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    expect(new Headers(init?.headers).get("authorization")).toBe("Bearer builder-token");
    if (u.endsWith("/keygen")) {
      sent.keygen.push(JSON.parse(String(init?.body)));
      return Response.json({ p12: Buffer.from("REAL-P12").toString("base64"), sha256: "AA:BB:CC" });
    }
    sent.archives.push(Buffer.from(init?.body as Uint8Array));
    const files = readTar(gunzipSync(sent.archives.at(-1)!));
    const gradle = files.find((f) => f.path === "android/app/build.gradle")!.data.toString();
    const pkg = /applicationId "([^"]+)"/.exec(gradle)![1];
    const code = /versionCode (\d+)/.exec(gradle)![1];
    const lines = [
      { type: "phase", phase: "unpack" },
      { type: "phase", phase: "gradle" },
      { type: "log", line: "> Task :app:bundleRelease" },
      options.fail
        ? { type: "result", ok: false, error: options.fail }
        : {
            type: "result",
            ok: true,
            aab: Buffer.from("AAB-BYTES").toString("base64"),
            apk: Buffer.from("APK-BYTES").toString("base64"),
            verify: "Verified using v2 scheme: true\nSigner #1 certificate DN: CN=Sky, O=Me",
            badging: `package: name='${pkg}' versionCode='${code}' versionName='1.0.0'\nsdkVersion:'26'\ntargetSdkVersion:'37'\napplication-label:'Sky'`,
            hasIndexHtml: true,
          },
    ];
    return new Response(lines.map((l) => JSON.stringify(l)).join("\n") + "\n", { status: 200, headers: { "content-type": "application/x-ndjson" } });
  }) as typeof fetch;
  return { sent, deps: { fetch: fetchImpl, url: "http://builder:4200", token: "builder-token" } };
}

describe("android builds", () => {
  it("creates the upload key once, sends a signed project, stores verified artifacts and advances the build number", async () => {
    await createUser("user_a");
    const { game } = await publishedGame("user_a");
    const builder = fakeBuilder();
    const ran: string[] = [];
    setShipRuntimeForTests({ builder: builder.deps, inline: async (job) => void ran.push(job.kind === "android-build" ? job.buildId : "") });

    const first = await startAndroidBuild("user_a", game.id);
    expect(first).toMatchObject({ status: "queued", versionCode: 1, gameVersion: 2 });
    await executeAndroidBuild(first.id);
    const [done] = await db().select().from(nativeBuilds).where(eq(nativeBuilds.id, first.id));
    expect(done).toMatchObject({ status: "succeeded", aabBytes: 9, apkBytes: 9, phase: "done" });
    expect(done.report).toMatchObject({ packageName: (await getOrCreateProject("user_a", game.id)).packageId, targetSdk: 37, permissions: [], hasIndexHtml: true, signer: "CN=Sky, O=Me" });
    expect(done.installToken).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect(done.log).toContain("> Task :app:bundleRelease");
    expect(Buffer.from((await buildStorage().get(done.aabKey!))!).toString()).toBe("AAB-BYTES");

    // The project sent to the builder carries the keystore and the published web build.
    const files = readTar(gunzipSync(builder.sent.archives[0]));
    const names = files.map((f) => f.path);
    expect(names).toEqual(expect.arrayContaining(["android/upload.p12", "android/keystore.properties", "android/app/src/main/assets/public/index.html", "android/app/src/main/assets/public/assets/index.js"]));
    expect(files.find((f) => f.path === "android/upload.p12")!.data.toString()).toBe("REAL-P12");
    expect(files.find((f) => f.path === "android/keystore.properties")!.data.toString()).toMatch(/storeFile=upload\.p12\nstoreType=pkcs12\nstorePassword=[A-Za-z0-9]{20,}\nkeyAlias=upload/);
    expect(builder.sent.keygen).toHaveLength(1);

    let project = await getOrCreateProject("user_a", game.id);
    expect(project).toMatchObject({ lastBuiltCode: 1, keystoreSha256: "AA:BB:CC" });

    // Second build: same key, next build number, no new keygen.
    const second = await startAndroidBuild("user_a", game.id);
    expect(second.versionCode).toBe(2);
    await executeAndroidBuild(second.id);
    expect(builder.sent.keygen).toHaveLength(1);
    expect(readTar(gunzipSync(builder.sent.archives[1])).find((f) => f.path === "android/upload.p12")!.data.toString()).toBe("REAL-P12");
    project = await getOrCreateProject("user_a", game.id);
    expect(project.lastBuiltCode).toBe(2);
    expect(ran).toEqual([first.id, second.id]);
  });

  it("refuses without a published build, a second build at once, and for other users", async () => {
    await createUser("user_a");
    await createUser("user_b");
    const unpublished = await createGame("user_a");
    setShipRuntimeForTests({ builder: fakeBuilder().deps, inline: async () => {} });
    await expect(startAndroidBuild("user_a", unpublished.id)).rejects.toThrow(/Publish the web version first/);
    const { game } = await publishedGame("user_a");
    await startAndroidBuild("user_a", game.id);
    await expect(startAndroidBuild("user_a", game.id)).rejects.toThrow(/already running/);
    await expect(startAndroidBuild("user_b", game.id)).rejects.toThrow("Game not found");
  });

  it("records a builder failure with its message and log, and fails stale builds", async () => {
    await createUser("user_a");
    const { game } = await publishedGame("user_a");
    setShipRuntimeForTests({ builder: fakeBuilder({ fail: "Gradle failed. See the log for details." }).deps, inline: async () => {} });
    const build = await startAndroidBuild("user_a", game.id);
    await executeAndroidBuild(build.id);
    const [row] = await db().select().from(nativeBuilds).where(eq(nativeBuilds.id, build.id));
    expect(row).toMatchObject({ status: "failed", error: "Gradle failed. See the log for details." });
    expect((await getOrCreateProject("user_a", game.id)).lastBuiltCode).toBe(0);

    const stale = await startAndroidBuild("user_a", game.id);
    await db().update(nativeBuilds).set({ heartbeatAt: new Date(Date.now() - 60 * 60_000) }).where(eq(nativeBuilds.id, stale.id));
    expect(await sweepStaleBuilds()).toBe(1);
  });
});

describe("store connections and Play upload", () => {
  it("never stores a rejected key, seals accepted ones, and uploads the latest build", async () => {
    await createUser("user_a");
    const { generateKeyPairSync } = await import("node:crypto");
    const pem = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();
    const json = JSON.stringify({ type: "service_account", client_email: "ci@proj.iam.gserviceaccount.com", private_key: pem });
    const reject = (async () => new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 })) as typeof fetch;
    await expect(connectGooglePlay("user_a", json, null, { fetch: reject })).rejects.toThrow(/Google refused this key/);
    expect(await db().select().from(storeConnections)).toHaveLength(0);

    const calls: string[] = [];
    const google = (async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      calls.push(`${init?.method ?? "GET"} ${u}`);
      if (u.includes("/token")) return Response.json({ access_token: "tok" });
      if (u.endsWith("/edits") && init?.method === "POST") return Response.json({ id: "e1" });
      if (u.includes("/bundles")) return Response.json({ versionCode: 1 });
      return Response.json({});
    }) as typeof fetch;
    const { connection } = await connectGooglePlay("user_a", json, null, { fetch: google });
    expect(connection).toEqual({ store: "google_play", label: "ci@proj.iam.gserviceaccount.com", status: "valid", verifiedAt: expect.any(String) });
    const [row] = await db().select().from(storeConnections);
    expect(row.ciphertext).not.toContain("PRIVATE KEY");
    expect(JSON.stringify(await listConnections("user_a"))).not.toContain("PRIVATE");
    expect((await openConnection("user_a", "google_play"))?.client_email).toBe("ci@proj.iam.gserviceaccount.com");

    const { game } = await publishedGame("user_a");
    setShipRuntimeForTests({ builder: fakeBuilder().deps, inline: async () => {} });
    const build = await startAndroidBuild("user_a", game.id);
    await executeAndroidBuild(build.id);
    await expect(uploadLatestToPlay("user_a", game.id, { track: "internal" }, { fetch: google })).rejects.toThrow(/first build by hand/);
    await db().update(appProjects).set({ playFirstUploadDone: true }).where(eq(appProjects.gameId, game.id));
    calls.length = 0;
    const release = await uploadLatestToPlay("user_a", game.id, { track: "internal", releaseNotes: "Hi" }, { fetch: google });
    expect(release).toMatchObject({ status: "uploaded", track: "internal", versionCode: 1, releaseStatus: "completed" });
    expect(calls.some((c) => c.includes(":commit"))).toBe(true);
    await expect(uploadLatestToPlay("user_a", game.id, { track: "internal" }, { fetch: google })).rejects.toThrow(/already on Google Play/);
  });
});

describe("installable web app (PWA)", () => {
  it("adds a manifest, icons and an offline service worker over every file", async () => {
    const { pwaEntries } = await import("@/lib/server/ship/pwa");
    const icon = await masterIcon("#123456");
    const entries = await pwaEntries(
      [
        { path: "index.html", data: Buffer.from(INDEX) },
        { path: "assets/index.js", data: Buffer.from("x") },
      ],
      icon,
      { appName: "Sky Runner", shortName: "Sky Runner", description: "Run", brandColor: "#123456", orientation: "landscape" },
    );
    const text = (p: string) => entries.find((e) => e.path === p)!.data.toString();
    const manifest = JSON.parse(text("manifest.webmanifest"));
    expect(manifest).toMatchObject({ name: "Sky Runner", start_url: "./", display: "fullscreen", orientation: "landscape", theme_color: "#123456" });
    expect(manifest.icons.map((i: { purpose: string; sizes: string }) => `${i.sizes} ${i.purpose}`)).toEqual(["192x192 any", "512x512 any", "512x512 maskable"]);
    const html = text("index.html");
    expect(html).toContain('<link rel="manifest" href="manifest.webmanifest" />');
    expect(html).toContain('navigator.serviceWorker.register("sw.js")');
    const sw = text("sw.js");
    for (const f of ["./index.html", "./assets/index.js", "./icons/icon-512.png", "./manifest.webmanifest"]) expect(sw).toContain(`"${f}"`);
    expect(() => new Function(sw.replace(/self\.addEventListener/g, "void"))).not.toThrow();
  });
});

describe("hosted privacy policy", () => {
  it("is public by slug, says nothing is collected, and disappears with the game", async () => {
    await createUser("user_a");
    const game = await createGame("user_a");
    const project = await getOrCreateProject("user_a", game.id);
    const policy = await policyBySlug(project.privacySlug);
    expect(policy?.appName).toBe(project.appName);
    const text = policySections(policy!).flatMap((s) => s.body).join(" ");
    expect(text).toContain("does not collect");
    expect(text).toContain("no accounts, ads or analytics");
    expect(await policyBySlug("nope")).toBeNull();
    await db().update(games).set({ deletedAt: new Date() }).where(eq(games.id, game.id));
    expect(await policyBySlug(project.privacySlug)).toBeNull();
  });

  it("drafts listings that stay inside store limits", () => {
    const listing = draftListing({ title: "T".repeat(80), pitch: "P".repeat(500) }, null, "a@b.co");
    expect(listing.title.length).toBeLessThanOrEqual(30);
    expect(listing.shortDescription.length).toBeLessThanOrEqual(80);
    expect(listing.keywords.length).toBeLessThanOrEqual(100);
  });
});
