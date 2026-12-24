import "server-only";

import { randomBytes } from "node:crypto";

import { Queue } from "bullmq";
import { and, desc, eq, inArray, lt, sql } from "drizzle-orm";

import { db, type Executor } from "@/lib/db";
import { isUniqueViolation } from "@/lib/db/errors";
import { appProjects, games, nativeBuilds, type AppProject, type NativeBuild } from "@/lib/db/schema";
import { serverEnv } from "@/lib/env";
import { runMobilePlaytest } from "@/lib/server/agent/playtest-mobile";
import { agentMode, redisOptions } from "@/lib/server/queue-config";
import { findChrome, launchLockedChrome } from "@/lib/server/chrome";
import { isUuid, requireGameAccessFor } from "@/lib/server/games/access";
import { buildStorage } from "@/lib/server/games/storage";
import { writeTarGz } from "@/lib/server/sandbox/archive";
import { nextVersionCode, SCREENSHOT_SPECS, SCREENSHOTS_PER_DEVICE, screenshotViewport } from "@/lib/ship/rules";
import type { ScreenshotAsset, ShipActivity } from "@/lib/ship/types";

import { storeScreenshot } from "./art";
import { ensureIcon, shipKey } from "./assets";
import {
  BuilderBusyError,
  builderBuild,
  builderConfigured,
  builderKeygen,
  BuilderUnavailableError,
  parseBadging,
  parseSigner,
  type BuilderDeps,
} from "./builder-client";
import { servicesTarget } from "@/lib/server/play/service";
import { androidEntries, type NativeConfig } from "./native-project";
import { readBuildFiles, servePublishedBuild } from "./preview-server";
import { getOrCreateProject, openKeystore, publishedBuildFor, ShipError, storeKeystore } from "./projects";

/**
 * Background work for shipping: Android builds, mobile playtests and store
 * screenshots. Same deployment model as agent runs: a BullMQ queue
 * (`ship-jobs`, run by the worker with concurrency 1, because Gradle and
 * Chrome are heavy) or inline in development.
 */

export const SHIP_QUEUE = "ship-jobs";

export type ShipJob =
  | { kind: "android-build"; buildId: string }
  | { kind: "playtest"; gameId: string; ownerId: string }
  | { kind: "screenshots"; gameId: string; ownerId: string };

const globalForShip = globalThis as unknown as {
  __gsShipQueue?: Queue<ShipJob>;
  __gsShipInline?: (job: ShipJob) => Promise<void>;
  __gsBuilderDeps?: BuilderDeps;
};

/** Tests swap the executor and the builder transport. */
export function setShipRuntimeForTests(runtime: { inline?: (job: ShipJob) => Promise<void>; builder?: BuilderDeps } | null) {
  globalForShip.__gsShipInline = runtime?.inline;
  globalForShip.__gsBuilderDeps = runtime?.builder;
}

function queue(): Queue<ShipJob> {
  globalForShip.__gsShipQueue ??= new Queue<ShipJob>(SHIP_QUEUE, { connection: redisOptions() });
  return globalForShip.__gsShipQueue;
}

export async function closeShipQueue() {
  await globalForShip.__gsShipQueue?.close();
  globalForShip.__gsShipQueue = undefined;
}

export async function dispatchShipJob(job: ShipJob): Promise<void> {
  if (agentMode() === "redis") {
    const id = job.kind === "android-build" ? `build-${job.buildId}` : `${job.kind}-${job.gameId}-${Date.now()}`;
    await queue().add(job.kind, job, { jobId: id, attempts: 1, removeOnComplete: 500, removeOnFail: 500 });
    return;
  }
  const run = globalForShip.__gsShipInline ?? executeShipJob;
  void run(job).catch((error) => console.error("[ship] inline job crashed", error));
}

export async function executeShipJob(job: ShipJob): Promise<void> {
  if (job.kind === "android-build") return executeAndroidBuild(job.buildId);
  if (job.kind === "playtest") return executePlaytest(job.ownerId, job.gameId);
  return executeScreenshots(job.ownerId, job.gameId);
}

/* --- Android builds ----------------------------------------------------------- */

/** A build whose worker stopped sending heartbeats for this long is failed. */
export const BUILD_STALE_MS = 25 * 60_000;

export async function sweepStaleBuilds(database: Executor = db()): Promise<number> {
  const rows = await database
    .update(nativeBuilds)
    .set({ status: "failed", error: "The build stopped responding and was cancelled. Try again.", finishedAt: new Date() })
    .where(and(inArray(nativeBuilds.status, ["queued", "building"]), lt(nativeBuilds.heartbeatAt, sql`now() - make_interval(secs => ${BUILD_STALE_MS / 1000})`)))
    .returning({ id: nativeBuilds.id });
  return rows.length;
}

/**
 * Queues an Android build of the published web build. Takes the next build
 * number (never reused) and saves it on the project, so "version bumped"
 * holds for every build without the owner having to remember.
 */
export async function startAndroidBuild(ownerId: string, gameId: string, database: Executor = db()): Promise<NativeBuild> {
  if (!builderConfigured() && !globalForShip.__gsBuilderDeps) throw new BuilderUnavailableError();
  const game = await requireGameAccessFor(gameId, ownerId, "write", database);
  const project = await getOrCreateProject(ownerId, gameId, database);
  const published = await publishedBuildFor(game, database);
  if (!published) throw new ShipError(422, "Publish the web version first. Apps are made from the published build.");
  await sweepStaleBuilds(database);
  const versionCode = nextVersionCode(project);
  let build: NativeBuild;
  try {
    build = await database.transaction(async (tx) => {
      await tx
        .update(appProjects)
        .set({ versionCode })
        .where(and(eq(appProjects.gameId, gameId), eq(appProjects.ownerId, ownerId)));
      const [row] = await tx
        .insert(nativeBuilds)
        .values({
          gameId,
          ownerId,
          gameBuildId: published.id,
          gameVersion: published.version,
          versionName: project.versionName,
          versionCode,
          packageId: project.packageId,
        })
        .returning();
      return row;
    });
  } catch (error) {
    if (isUniqueViolation(error, "native_builds_one_active_uq")) throw new ShipError(409, "A build is already running for this game.");
    throw error;
  }
  await dispatchShipJob({ kind: "android-build", buildId: build.id });
  return build;
}

const LOG_MAX = 200_000;

async function patchBuild(id: string, set: Partial<typeof nativeBuilds.$inferInsert>, database: Executor) {
  await database.update(nativeBuilds).set({ ...set, heartbeatAt: new Date() }).where(eq(nativeBuilds.id, id));
}

function nativeConfig(project: AppProject, orientation: NativeConfig["orientation"], versionCode: number, versionName: string): NativeConfig {
  return {
    appName: project.appName,
    packageId: project.packageId,
    iosBundleId: project.iosBundleId ?? project.packageId,
    versionName,
    versionCode,
    orientation,
    brandColor: project.brandColor,
  };
}

/** Keystore password: random, letters/digits only (keytool and Gradle properties safe). */
function newPassword() {
  return randomBytes(24).toString("base64url").replace(/[^A-Za-z0-9]/g, "").slice(0, 32).padEnd(20, "x");
}

export async function executeAndroidBuild(buildId: string, database: Executor = db()): Promise<void> {
  const deps = globalForShip.__gsBuilderDeps ?? {};
  const [build] = await database.select().from(nativeBuilds).where(eq(nativeBuilds.id, buildId)).limit(1);
  if (!build || build.status !== "queued") return;
  let log = "";
  let pending = false;
  let lastFlush = 0;
  const flush = async (force = false) => {
    if (!pending || (!force && Date.now() - lastFlush < 1000)) return;
    pending = false;
    lastFlush = Date.now();
    await patchBuild(buildId, { log: log.slice(-LOG_MAX) }, database);
  };
  const say = async (line: string) => {
    log += `${line}\n`;
    pending = true;
    await flush();
  };
  try {
    await patchBuild(buildId, { status: "building", startedAt: new Date(), phase: "prepare" }, database);
    const [game] = await database.select().from(games).where(eq(games.id, build.gameId)).limit(1);
    let project = await getOrCreateProject(build.ownerId, build.gameId, database);
    const published = game ? await publishedBuildFor(game, database) : null;
    if (!game || !published) throw new ShipError(422, "The game is no longer published.");

    await say(`GameSmith: wrapping v${published.version} as ${build.packageId} ${build.versionName} (${build.versionCode})`);
    let keystore = openKeystore(project);
    if (!keystore) {
      await say("GameSmith: creating your upload key (first build)");
      const password = newPassword();
      const dname = `CN=${project.appName.replace(/[^A-Za-z0-9 .'&-]/g, "").slice(0, 60) || "Game"}, O=${(project.privacy.publisher || "Independent").replace(/[^A-Za-z0-9 .'&-]/g, "").slice(0, 60) || "Independent"}`;
      const made = await builderKeygen({ alias: "upload", password, dname }, deps);
      const saved = await storeKeystore(build.ownerId, build.gameId, { p12: made.p12, password, alias: "upload", sha256: made.sha256 }, database);
      project = saved ?? (await getOrCreateProject(build.ownerId, build.gameId, database));
      keystore = openKeystore(project);
      if (!keystore) throw new Error("The upload key could not be saved.");
    }

    const icon = await ensureIcon(project, database);
    const web = await readBuildFiles(published);
    const entries = await androidEntries({
      config: { ...nativeConfig(project, game.orientation, build.versionCode, build.versionName), services: await servicesTarget(game.id, serverEnv().NEXT_PUBLIC_APP_URL, database) },
      web,
      icon,
      androidSecrets: {
        "upload.p12": Buffer.from(keystore.p12, "base64"),
        "keystore.properties": Buffer.from(
          `storeFile=upload.p12\nstoreType=pkcs12\nstorePassword=${keystore.password}\nkeyAlias=${keystore.alias}\nkeyPassword=${keystore.password}\n`,
        ),
      },
    });
    const archive = writeTarGz(entries);
    await say(`GameSmith: project ready (${entries.length} files, ${Math.round(archive.length / 1024)} KB). Starting Gradle.`);

    const result = await builderBuild(
      archive,
      async (event) => {
        if (event.type === "phase") {
          await patchBuild(buildId, { phase: event.phase }, database);
          await say(`GameSmith: ${event.phase}`);
        } else await say(event.line);
      },
      deps,
    );
    if (!result.ok) throw new ShipError(422, result.error);

    const aab = Buffer.from(result.aab, "base64");
    const apk = Buffer.from(result.apk, "base64");
    const aabKey = shipKey(build.gameId, `native/${build.id}/app-release.aab`);
    const apkKey = shipKey(build.gameId, `native/${build.id}/app-release.apk`);
    await buildStorage().put(aabKey, aab);
    await buildStorage().put(apkKey, apk);
    const badging = parseBadging(result.badging);
    if (badging.packageName && badging.packageName !== build.packageId) throw new ShipError(422, `The APK's package is ${badging.packageName}, expected ${build.packageId}.`);
    await say(`GameSmith: signed and verified. AAB ${Math.round(aab.length / 1024)} KB, APK ${Math.round(apk.length / 1024)} KB, target SDK ${badging.targetSdk}.`);
    await flush(true);
    await database.transaction(async (tx) => {
      await tx
        .update(nativeBuilds)
        .set({
          status: "succeeded",
          phase: "done",
          aabKey,
          apkKey,
          aabBytes: aab.length,
          apkBytes: apk.length,
          report: { ...badging, hasIndexHtml: result.hasIndexHtml, signer: parseSigner(result.verify) },
          installToken: randomBytes(18).toString("base64url"),
          log: log.slice(-LOG_MAX),
          finishedAt: new Date(),
          heartbeatAt: new Date(),
        })
        .where(eq(nativeBuilds.id, buildId));
      await tx
        .update(appProjects)
        .set({ lastBuiltCode: sql`greatest(${appProjects.lastBuiltCode}, ${build.versionCode})` })
        .where(eq(appProjects.gameId, build.gameId));
    });
  } catch (error) {
    const message =
      error instanceof ShipError || error instanceof BuilderUnavailableError
        ? error.message
        : error instanceof BuilderBusyError
          ? "The builder was busy. Try again in a minute."
          : "The build failed. See the log for details.";
    if (!(error instanceof ShipError)) console.error("[ship] android build failed", error);
    log += `GameSmith: ${message}\n`;
    await database
      .update(nativeBuilds)
      .set({ status: "failed", error: message, log: log.slice(-LOG_MAX), finishedAt: new Date(), heartbeatAt: new Date() })
      .where(eq(nativeBuilds.id, buildId));
  }
}

export async function listNativeBuilds(ownerId: string, gameId: string, limit = 10, database: Executor = db()) {
  await requireGameAccessFor(gameId, ownerId, "write", database);
  return database
    .select()
    .from(nativeBuilds)
    .where(and(eq(nativeBuilds.gameId, gameId), eq(nativeBuilds.ownerId, ownerId)))
    .orderBy(desc(nativeBuilds.createdAt))
    .limit(limit);
}

export async function getNativeBuild(ownerId: string, gameId: string, buildId: string, database: Executor = db()) {
  await requireGameAccessFor(gameId, ownerId, "write", database);
  if (!isUuid(buildId)) throw new ShipError(404, "Build not found.");
  const [row] = await database
    .select()
    .from(nativeBuilds)
    .where(and(eq(nativeBuilds.id, buildId), eq(nativeBuilds.gameId, gameId), eq(nativeBuilds.ownerId, ownerId)))
    .limit(1);
  if (!row) throw new ShipError(404, "Build not found.");
  return row;
}

/** Public install link (QR code): the token is the capability, only for a succeeded build of a live game. */
export async function buildByInstallToken(token: string, database: Executor = db()) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  const [row] = await database
    .select({ build: nativeBuilds, appName: appProjects.appName, deletedAt: games.deletedAt })
    .from(nativeBuilds)
    .innerJoin(games, eq(games.id, nativeBuilds.gameId))
    .innerJoin(appProjects, eq(appProjects.gameId, nativeBuilds.gameId))
    .where(and(eq(nativeBuilds.installToken, token), eq(nativeBuilds.status, "succeeded")))
    .limit(1);
  if (!row || row.deletedAt || !row.build.apkKey) return null;
  return row;
}

/* --- Playtest and screenshots ---------------------------------------------- */

/** Same lookup as the agent's playtest: PLAYTEST_CHROME_PATH, else a Chrome installed in a usual place. */
export function chromePath(): string | null {
  return findChrome(serverEnv().PLAYTEST_CHROME_PATH);
}

async function setActivity(ownerId: string, gameId: string, activity: ShipActivity, database: Executor, extra: Partial<typeof appProjects.$inferInsert> = {}) {
  await database
    .update(appProjects)
    .set({ activity, ...extra })
    .where(and(eq(appProjects.gameId, gameId), eq(appProjects.ownerId, ownerId)));
}

export async function startShipTask(ownerId: string, gameId: string, kind: "playtest" | "screenshots", database: Executor = db()) {
  const game = await requireGameAccessFor(gameId, ownerId, "write", database);
  const project = await getOrCreateProject(ownerId, gameId, database);
  if (!chromePath()) throw new ShipError(503, "Automatic playtests and screenshots aren't set up on this server. Upload screenshots yourself, and test on your phone with the install link.");
  if (!(await publishedBuildFor(game, database))) throw new ShipError(422, "Publish the web version first.");
  const busySince = project.activity?.status === "running" ? Date.parse(project.activity.at) : 0;
  if (busySince && Date.now() - busySince < 5 * 60_000) throw new ShipError(409, "Already working on it. Give it a moment.");
  await setActivity(ownerId, gameId, { kind, status: "running", at: new Date().toISOString() }, database);
  await dispatchShipJob({ kind, gameId, ownerId });
}

async function gameAndBuild(ownerId: string, gameId: string, database: Executor) {
  const game = await requireGameAccessFor(gameId, ownerId, "write", database);
  const published = await publishedBuildFor(game, database);
  if (!published) throw new ShipError(422, "The game is no longer published.");
  return { game, published };
}

/** Text of the game's own scripts, to spot restart/pause screens that aren't open at load. */
async function scriptText(files: { path: string; data: Buffer }[]): Promise<string> {
  return files
    .filter((f) => f.path.endsWith(".js") || f.path.endsWith(".html"))
    .map((f) => f.data.toString("utf8"))
    .join("\n")
    .slice(0, 2_000_000);
}

export async function executePlaytest(ownerId: string, gameId: string, database: Executor = db()) {
  const at = () => new Date().toISOString();
  try {
    const executablePath = chromePath();
    if (!executablePath) throw new ShipError(503, "Chrome isn't configured.");
    const { game, published } = await gameAndBuild(ownerId, gameId, database);
    const files = await readBuildFiles(published);
    const server = await servePublishedBuild(published);
    try {
      const result = await runMobilePlaytest(server.url, published.version, {
        executablePath,
        orientation: game.orientation,
        sourceText: await scriptText(files),
      });
      await setActivity(ownerId, gameId, { kind: "playtest", status: "done", at: at() }, database, { mobilePlaytest: result });
    } finally {
      await server.close();
    }
  } catch (error) {
    if (!(error instanceof ShipError)) console.error("[ship] playtest failed", error);
    await setActivity(ownerId, gameId, { kind: "playtest", status: "failed", at: at(), error: error instanceof ShipError ? error.message : "The playtest couldn't run. Try again." }, database);
  }
}

export async function executeScreenshots(ownerId: string, gameId: string, database: Executor = db()) {
  const at = () => new Date().toISOString();
  try {
    const executablePath = chromePath();
    if (!executablePath) throw new ShipError(503, "Chrome isn't configured.");
    const { game, published } = await gameAndBuild(ownerId, gameId, database);
    const wanted = SCREENSHOT_SPECS.filter((s) => (s.store === "google_play" ? game.targets.includes("android") : game.targets.includes("ios")));
    const specs = wanted.length ? wanted : SCREENSHOT_SPECS.filter((s) => s.store === "google_play");
    const orientation = game.orientation === "both" ? "portrait" : game.orientation;
    const server = await servePublishedBuild(published);
    const captured: ScreenshotAsset[] = [];
    // Locked to the local build server: the published game's code can't reach anything else (lib/server/chrome.ts).
    const browser = await launchLockedChrome({ executablePath, url: server.url, sandbox: "off" }).catch(async (error) => {
      await server.close();
      throw error;
    });
    try {
      for (const spec of specs) {
        const viewport = screenshotViewport(spec, orientation);
        const context = await browser.newContext({ viewport, deviceScaleFactor: spec.scale, isMobile: spec.device !== "ipad", hasTouch: true });
        const page = await context.newPage();
        await page.goto(server.url, { waitUntil: "load", timeout: 30_000 });
        await page.waitForTimeout(1800);
        // Get past the start screen: games start on a tap.
        await page.touchscreen.tap(viewport.width / 2, viewport.height / 2);
        for (let i = 0; i < SCREENSHOTS_PER_DEVICE; i++) {
          await page.waitForTimeout(i === 0 ? 1500 : 2200);
          if (i > 0) await page.touchscreen.tap(viewport.width * (0.3 + 0.2 * i), viewport.height * 0.6);
          const jpeg = await storeScreenshot(await page.screenshot({ type: "png" }));
          const key = shipKey(gameId, `screens/${spec.device}-${i + 1}-${published.version}.jpg`);
          await buildStorage().put(key, jpeg);
          captured.push({ device: spec.device, key, width: viewport.width * spec.scale, height: viewport.height * spec.scale, source: "captured" });
        }
        await context.close();
      }
    } finally {
      await browser.close();
      await server.close();
    }
    const project = await getOrCreateProject(ownerId, gameId, database);
    const devices = new Set(captured.map((c) => c.device));
    const screenshots = [...project.screenshots.filter((s) => s.source === "uploaded" || !devices.has(s.device)), ...captured];
    await setActivity(ownerId, gameId, { kind: "screenshots", status: "done", at: at() }, database, { screenshots });
    // A generated icon follows the new gameplay; an uploaded one is the owner's choice and stays.
    if (project.iconSource !== "uploaded") {
      const fresh = await getOrCreateProject(ownerId, gameId, database);
      await database.update(appProjects).set({ iconKey: null }).where(eq(appProjects.gameId, gameId));
      await ensureIcon({ ...fresh, iconKey: null }, database);
    }
  } catch (error) {
    if (!(error instanceof ShipError)) console.error("[ship] screenshots failed", error);
    await setActivity(ownerId, gameId, { kind: "screenshots", status: "failed", at: at(), error: error instanceof ShipError ? error.message : "Screenshots couldn't be taken. Try again." }, database);
  }
}
