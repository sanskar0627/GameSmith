import "server-only";

import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { and, desc, eq, lt } from "drizzle-orm";

import { db, type Executor } from "@/lib/db";
import { appProjects, portalReleases, portalSettings, type GameBuild, type PortalRelease } from "@/lib/db/schema";
import { reportError } from "@/lib/observability/report";
import { blockingChecks, evaluatePortal, ITCH_CHANNEL, ITCH_TARGET, packageBlockers, type BuildFacts, type MobileStatus } from "@/lib/portals/rules";
import { setupSteps } from "@/lib/portals/steps";
import { PORTALS, type PortalCard, type PortalId, type PortalReleaseInfo, type PortalSettings, type PortalsState } from "@/lib/portals/types";
import { serverEnv } from "@/lib/env";
import { requireGameAccessFor } from "@/lib/server/games/access";
import { allowedOriginsFor } from "@/lib/server/play/origins";
import { servicesTarget } from "@/lib/server/play/service";
import { originPresets } from "@/lib/services/origins";
import { publishedBuildFor } from "@/lib/server/games/publish";
import { writeZip } from "@/lib/server/sandbox/archive";
import { readBuildFiles } from "@/lib/server/ship/preview-server";
import type { WebFile } from "@/lib/server/ship/native-project";

import { listPortalConnections, openPortalKey } from "./connections";
import { butlerPath, butlerPush } from "./itch";
import { PortalError, portalPackage, SERVICES_PORTALS, type PortalPackage } from "./package";
import { scanBuild } from "./scan";

const STALE_UPLOAD_MS = 20 * 60_000;
const DEFAULT_BRAND = "#111111";

type Loaded = { web: WebFile[]; facts: BuildFacts };
const cache = new Map<string, Loaded>();

async function loadBuild(build: GameBuild): Promise<Loaded> {
  const hit = cache.get(build.id);
  if (hit) return hit;
  const web = await readBuildFiles(build);
  const loaded = { web, facts: scanBuild(web) };
  cache.set(build.id, loaded);
  while (cache.size > 8) cache.delete(cache.keys().next().value!);
  return loaded;
}

export function packageFacts(facts: BuildFacts, pkg: PortalPackage): BuildFacts {
  const original = new Set(facts.files.map((f) => f.path));
  const added = pkg.entries.filter((e) => !original.has(e.path) && /\.js$/.test(e.path)).reduce((n, e) => n + e.data.length, 0);
  return {
    ...facts,
    files: pkg.entries.map((e) => ({ path: e.path, size: e.data.length })),
    totalBytes: pkg.bytes,
    entryBytes: facts.entryBytes + added,
    hasViewport: facts.hasViewport || pkg.entries.some((e) => e.path === "index.html" && /name="viewport"/.test(e.data.toString("utf8"))),
  };
}

async function settingsFor(gameId: string, database: Executor): Promise<PortalSettings> {
  const [row] = await database.select().from(portalSettings).where(eq(portalSettings.gameId, gameId)).limit(1);
  return row?.settings ?? {};
}

async function projectFor(gameId: string, database: Executor) {
  const [row] = await database
    .select({ brandColor: appProjects.brandColor, mobilePlaytest: appProjects.mobilePlaytest, appName: appProjects.appName })
    .from(appProjects)
    .where(eq(appProjects.gameId, gameId))
    .limit(1);
  return row ?? null;
}

function mobileStatus(playtest: { ok: boolean } | null | undefined): MobileStatus {
  if (!playtest) return "untested";
  return playtest.ok ? "passed" : "failed";
}

function releaseInfo(r: PortalRelease): PortalReleaseInfo {
  return {
    id: r.id,
    portal: r.portal as PortalId,
    status: r.status as PortalReleaseInfo["status"],
    target: r.target,
    version: r.version,
    bytes: r.bytes,
    error: r.error,
    createdAt: r.createdAt.toISOString(),
    finishedAt: r.finishedAt?.toISOString() ?? null,
  };
}

async function sweepStaleUploads(database: Executor) {
  await database
    .update(portalReleases)
    .set({ status: "failed", error: "The upload stopped answering.", finishedAt: new Date() })
    .where(and(eq(portalReleases.status, "uploading"), lt(portalReleases.createdAt, new Date(Date.now() - STALE_UPLOAD_MS))));
}

type Context = {
  game: Awaited<ReturnType<typeof requireGameAccessFor>>;
  build: GameBuild | null;
  loaded: Loaded | null;
  settings: PortalSettings;
  brandColor: string;
  mobile: MobileStatus;
  services: { api: string; game: string; key: string } | null;
};

async function context(userId: string, gameId: string, database: Executor): Promise<Context> {
  const game = await requireGameAccessFor(gameId, userId, "write", database);
  const [build, settings, project] = await Promise.all([publishedBuildFor(game, database), settingsFor(game.id, database), projectFor(game.id, database)]);
  const loaded = build ? await loadBuild(build) : null;
  const services = build ? await servicesTarget(game.id, serverEnv().NEXT_PUBLIC_APP_URL, database) : null;
  return { game, build, loaded, settings, brandColor: project?.brandColor ?? DEFAULT_BRAND, mobile: mobileStatus(project?.mobilePlaytest), services };
}

async function packageFor(ctx: Context, portal: PortalId): Promise<PortalPackage | null> {
  if (!ctx.loaded) return null;
  return portalPackage({ portal, web: ctx.loaded.web, title: ctx.game.title, brandColor: ctx.brandColor, settings: ctx.settings, services: ctx.services });
}

export async function portalsState(userId: string, gameId: string, database: Executor = db()): Promise<PortalsState> {
  const ctx = await context(userId, gameId, database);
  await sweepStaleUploads(database);
  const [connections, releaseRows] = await Promise.all([
    listPortalConnections(userId, database),
    database.select().from(portalReleases).where(eq(portalReleases.gameId, ctx.game.id)).orderBy(desc(portalReleases.createdAt)).limit(10),
  ]);
  const releases = releaseRows.map(releaseInfo);
  const itchConnected = connections.some((c) => c.kind === "itch");
  const itchUploadAvailable = Boolean(butlerPath());
  const cards: PortalCard[] = [];
  for (const portal of PORTALS) {
    const pkg = await packageFor(ctx, portal);
    const facts = pkg && ctx.loaded ? packageFacts(ctx.loaded.facts, pkg) : null;
    const checks = evaluatePortal(portal, {
      published: ctx.build ? { version: ctx.build.version } : null,
      facts,
      mobile: ctx.mobile,
      settings: ctx.settings,
      itchConnected,
      itchUploadAvailable,
    });
    const blocking = blockingChecks(checks).length;
    const latest = releases.find((r) => r.portal === portal);
    const status: PortalCard["status"] =
      latest?.status === "uploading"
        ? "uploading"
        : latest?.status === "uploaded" && ctx.build && latest.version === ctx.build.version
          ? "uploaded"
          : blocking
            ? "blocked"
            : "ready";
    cards.push({ id: portal, checks, blocking, status, packageBytes: pkg?.bytes ?? null, downloadUrl: `/api/games/${ctx.game.id}/portals/${portal}`, setupSteps: setupSteps(portal, ctx.settings, servicesHost(ctx)) });
  }
  return {
    gameId: ctx.game.id,
    gameTitle: ctx.game.title,
    published: ctx.build ? { version: ctx.build.version, bytes: ctx.build.bytes, files: ctx.build.files.length } : null,
    settings: ctx.settings,
    cards,
    connections,
    releases,
    capabilities: { itchUpload: itchUploadAvailable },
    online: {
      origins: await allowedOriginsFor(ctx.game.id, database),
      presets: originPresets(ctx.settings),
      apiHost: new URL(serverEnv().NEXT_PUBLIC_APP_URL).host,
      servicesPortals: [...SERVICES_PORTALS],
    },
  };
}

function servicesHost(ctx: Context): string | undefined {
  return ctx.services ? new URL(ctx.services.api).host : undefined;
}

export async function savePortalSettings(userId: string, gameId: string, patch: PortalSettings, database: Executor = db()): Promise<void> {
  const game = await requireGameAccessFor(gameId, userId, "write", database);
  const next: PortalSettings = { ...(await settingsFor(game.id, database)) };
  for (const [key, value] of Object.entries(patch) as [keyof PortalSettings, string | undefined][]) {
    if (value === undefined) continue;
    if (value === "") delete next[key];
    else next[key] = value;
  }
  await database
    .insert(portalSettings)
    .values({ gameId: game.id, settings: next })
    .onConflictDoUpdate({ target: portalSettings.gameId, set: { settings: next, updatedAt: new Date() } });
}

async function checkedPackage(ctx: Context, portal: PortalId): Promise<PortalPackage> {
  const pkg = await packageFor(ctx, portal);
  if (!pkg || !ctx.loaded || !ctx.build) throw new PortalError(422, "Publish the game first. Every package is made from the published build.");
  const checks = evaluatePortal(portal, {
    published: { version: ctx.build.version },
    facts: packageFacts(ctx.loaded.facts, pkg),
    mobile: ctx.mobile,
    settings: ctx.settings,
    itchConnected: false,
    itchUploadAvailable: false,
  });
  const blockers = packageBlockers(checks);
  if (blockers.length) throw new PortalError(422, `Can't package for this portal yet: ${blockers.map((c) => c.label.toLowerCase()).join("; ")}.`);
  return pkg;
}

export async function downloadPortalPackage(userId: string, gameId: string, portal: PortalId, database: Executor = db()) {
  const ctx = await context(userId, gameId, database);
  const pkg = await checkedPackage(ctx, portal);
  return { filename: pkg.filename, data: writeZip(pkg.entries) };
}

export type UploadDeps = { database?: Executor; wait?: boolean; butler?: string | null; spawn?: Parameters<typeof butlerPush>[0]["spawn"] };

export async function uploadToItch(userId: string, gameId: string, deps: UploadDeps = {}): Promise<PortalReleaseInfo> {
  const database = deps.database ?? db();
  const butler = deps.butler === undefined ? butlerPath() : deps.butler;
  if (!butler) throw new PortalError(503, "Direct upload to itch.io isn't set up on this server. Download the zip and upload it on itch.io.");
  const ctx = await context(userId, gameId, database);
  const target = ctx.settings.itchTarget ?? "";
  const channel = ctx.settings.itchChannel || "html5";
  if (!ITCH_TARGET.test(target)) throw new PortalError(422, "Choose which itch.io game gets this build.", "itchTarget");
  if (!ITCH_CHANNEL.test(channel)) throw new PortalError(422, "That channel name isn't valid.", "itchChannel");
  const key = await openPortalKey(userId, "itch", database);
  if (!key) throw new PortalError(422, "Connect your itch.io API key first.", "key");
  const pkg = await checkedPackage(ctx, "itch");
  const build = ctx.build!;
  await sweepStaleUploads(database);
  let release: PortalRelease;
  try {
    [release] = await database
      .insert(portalReleases)
      .values({ gameId: ctx.game.id, ownerId: userId, portal: "itch", target: `${target}:${channel}`, buildId: build.id, version: build.version, bytes: pkg.bytes })
      .returning();
  } catch (error) {
    if ((error as { code?: string }).code === "23505" || (error as { cause?: { code?: string } }).cause?.code === "23505")
      throw new PortalError(409, "An upload to itch.io is already running.");
    throw error;
  }
  const zip = writeZip(pkg.entries);
  const run = async () => {
    const work = await mkdtemp(path.join(tmpdir(), "gs-itch-"));
    try {
      const zipPath = path.join(work, pkg.filename);
      await writeFile(zipPath, zip, { mode: 0o600 });
      const result = await butlerPush({ butler, zipPath, target, channel, userVersion: `v${build.version}`, apiKey: key, home: work, spawn: deps.spawn });
      await database
        .update(portalReleases)
        .set({ status: result.ok ? "uploaded" : "failed", log: result.log, error: result.ok ? null : lastLine(result.log) ?? "The upload failed.", finishedAt: new Date() })
        .where(eq(portalReleases.id, release.id));
    } catch (error) {
      console.error("[portals] itch upload failed", error);
      void reportError(error, { source: "portals", tags: { kind: "itch-upload", releaseId: release.id } });
      await database
        .update(portalReleases)
        .set({ status: "failed", error: "The upload failed.", finishedAt: new Date() })
        .where(eq(portalReleases.id, release.id))
        .catch(() => {});
    } finally {
      await rm(work, { recursive: true, force: true }).catch(() => {});
    }
  };
  if (deps.wait) await run();
  else void run();
  const [fresh] = await database.select().from(portalReleases).where(eq(portalReleases.id, release.id)).limit(1);
  return releaseInfo(fresh ?? release);
}

function lastLine(log: string): string | null {
  const lines = log
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const line = lines.at(-1);
  return line ? line.slice(0, 300) : null;
}
