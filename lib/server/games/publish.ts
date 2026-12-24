import "server-only";

import { randomBytes, randomUUID } from "node:crypto";

import { and, desc, eq, isNull } from "drizzle-orm";

import { db, type Database, type Executor } from "@/lib/db";
import { gameBuilds, games, users, type BuildFile, type Game, type GameBuild } from "@/lib/db/schema";
import { serverEnv } from "@/lib/env";
import type { GameVisibility } from "@/lib/games/types";
import { syncKit } from "@/lib/server/agent/kit-sync";
import { archiveName, writeZip, type ArchiveEntry } from "@/lib/server/sandbox/archive";
import { SandboxError, type SandboxClient } from "@/lib/server/sandbox/client";
import { readTarGz, recordSandbox, runSandbox } from "@/lib/server/sandbox/service";
import { ensureServices, saveServicesConfig } from "@/lib/server/play/service";
import { clearServicesUsage, liveSourceUsage, storeServicesUsage } from "@/lib/server/play/usage";
import { emptyServicesConfig, parseServicesConfig, SERVICES_CONFIG_FILE, type ServicesConfig } from "@/lib/services/config";

import { GameNotFoundError, isUuid, requireGameAccessFor } from "./access";
import { withGameLock } from "./lock";
import { buildFileKey, buildStorage } from "./storage";

export class PublishError extends Error {
  constructor(
    readonly status: 404 | 409 | 422,
    message: string,
  ) {
    super(message);
    this.name = "PublishError";
  }
}

const KEEP_BUILDS = 3;
const MAX_BUILD_FILES = 2000;

export type PublishInfo = {
  published: boolean;
  version: number | null;
  publishedAt: string | null;
  playPath: string;
  files: number;
  bytes: number;
  currentVersion: number;
};

export function newContentKey(): string {
  return randomBytes(18).toString("base64url");
}

export function contentBase(gameId: string, contentKey: string): string {
  const origin = serverEnv().PUBLISH_CONTENT_ORIGIN?.replace(/\/$/, "") ?? "";
  return `${origin}/play/${gameId}/b/${contentKey}/`;
}

function info(game: Game, build: GameBuild | null): PublishInfo {
  return {
    published: Boolean(build && game.publishedBuildId === build.id),
    version: build?.version ?? null,
    publishedAt: game.publishedAt?.toISOString() ?? null,
    playPath: `/play/${game.id}`,
    files: build?.files.length ?? 0,
    bytes: build?.bytes ?? 0,
    currentVersion: game.currentVersion,
  };
}

export async function publishedBuildFor(game: Game, database: Executor = db()): Promise<GameBuild | null> {
  if (!game.publishedBuildId) return null;
  const [build] = await database.select().from(gameBuilds).where(eq(gameBuilds.id, game.publishedBuildId)).limit(1);
  return build ?? null;
}

export async function publishInfo(userId: string, gameId: string, database: Executor = db()): Promise<PublishInfo> {
  const game = await requireGameAccessFor(gameId, userId, "write", database);
  return info(game, await publishedBuildFor(game, database));
}

async function ensureRunning(sandbox: SandboxClient, game: Game, database: Executor) {
  if (!(await sandbox.status(game.id)).running) {
    await sandbox.start(game.id);
    await recordSandbox(game.id, "running", database);
  }
}

async function buildFiles(sandbox: SandboxClient, game: Game, database: Executor): Promise<ArchiveEntry[]> {
  await ensureRunning(sandbox, game, database);
  await syncKit(sandbox, game.id).catch((error) => console.error("[publish] kit sync failed", (error as Error)?.message));
  let entries: ArchiveEntry[];
  try {
    entries = (await readTarGz(await sandbox.build(game.id))).filter((e) => !e.dir);
  } catch (error) {
    if (error instanceof SandboxError && error.status === 422) throw new PublishError(422, error.message);
    throw error;
  }
  if (!entries.some((e) => e.path === "index.html")) {
    throw new PublishError(422, "The build has no index.html, so there is nothing to play.");
  }
  if (entries.length > MAX_BUILD_FILES) throw new PublishError(422, `The build has more than ${MAX_BUILD_FILES} files.`);
  return entries;
}

function servicesConfigFrom(entries: ArchiveEntry[]): ServicesConfig {
  const file = entries.find((e) => e.path === SERVICES_CONFIG_FILE);
  if (!file) return emptyServicesConfig();
  const parsed = parseServicesConfig(file.data.toString("utf8"));
  if (!parsed.ok) throw new PublishError(422, parsed.error);
  return parsed.config;
}

export async function publishGame(userId: string, gameId: string, database: Database = db()): Promise<PublishInfo> {
  const storage = buildStorage();
  let written: string | null = null;
  try {
    const result = await withGameLock(
      userId,
      gameId,
      async (tx, game) => {
        const sandbox = runSandbox();
        const entries = await buildFiles(sandbox, game, tx);
        const servicesConfig = servicesConfigFrom(entries);
        const usage = await liveSourceUsage(sandbox, game.id, servicesConfig).catch((error) => {
          console.error("[publish] could not read the source for services usage", (error as Error)?.message);
          return null;
        });
        const buildId = randomUUID();
        written = `${game.id}/${buildId}`;
        for (const entry of entries) await storage.put(buildFileKey(game.id, buildId, entry.path), entry.data);
        const files: BuildFile[] = entries.map((e) => ({ path: e.path, size: e.data.length }));
        const [build] = await tx
          .insert(gameBuilds)
          .values({
            id: buildId,
            gameId: game.id,
            version: game.currentVersion,
            contentKey: newContentKey(),
            files,
            bytes: files.reduce((sum, f) => sum + f.size, 0),
          })
          .returning();
        const [updated] = await tx
          .update(games)
          .set({ publishedBuildId: build.id, publishedAt: new Date() })
          .where(eq(games.id, game.id))
          .returning();
        await ensureServices(game.id, tx);
        await saveServicesConfig(game.id, servicesConfig, tx);
        if (usage) await storeServicesUsage(game.id, usage, tx);
        else await clearServicesUsage(game.id, tx);
        return info(updated, build);
      },
      database,
    );
    written = null;
    await pruneBuilds(gameId, database).catch((error) => console.error("[publish] pruning old builds failed", error));
    return result;
  } finally {
    if (written) await storage.deletePrefix(written).catch(() => {});
  }
}

async function pruneBuilds(gameId: string, database: Executor) {
  const [game] = await database.select().from(games).where(eq(games.id, gameId)).limit(1);
  if (!game) return;
  const rows = await database
    .select({ id: gameBuilds.id })
    .from(gameBuilds)
    .where(eq(gameBuilds.gameId, gameId))
    .orderBy(desc(gameBuilds.createdAt));
  const stale = rows.slice(KEEP_BUILDS).filter((r) => r.id !== game.publishedBuildId);
  for (const row of stale) {
    await database.delete(gameBuilds).where(eq(gameBuilds.id, row.id));
    await buildStorage().deletePrefix(`${gameId}/${row.id}`);
  }
}

export async function unpublishGame(userId: string, gameId: string, database: Database = db()): Promise<PublishInfo> {
  if (!isUuid(gameId)) throw new GameNotFoundError();
  const [game] = await database
    .update(games)
    .set({ publishedBuildId: null, publishedAt: null })
    .where(and(eq(games.id, gameId), eq(games.ownerId, userId), isNull(games.deletedAt)))
    .returning();
  if (!game) throw new GameNotFoundError();
  await database.delete(gameBuilds).where(eq(gameBuilds.gameId, game.id));
  await buildStorage().deletePrefix(game.id);
  return info(game, null);
}

export async function rotateContentKeys(gameId: string, database: Executor = db()) {
  const rows = await database.select({ id: gameBuilds.id }).from(gameBuilds).where(eq(gameBuilds.gameId, gameId));
  for (const row of rows) {
    await database.update(gameBuilds).set({ contentKey: newContentKey() }).where(eq(gameBuilds.id, row.id));
  }
}

export type Playable = {
  id: string;
  title: string;
  pitch: string;
  visibility: GameVisibility;
  isOwner: boolean;
  build: { src: string; version: number; publishedAt: string } | null;
};

export async function playableGame(gameId: string, viewerId: string | null, database: Executor = db()): Promise<Playable | null> {
  let game: Game;
  try {
    game = await requireGameAccessFor(gameId, viewerId, "read", database);
  } catch (error) {
    if (error instanceof GameNotFoundError) return null;
    throw error;
  }
  const [owner] = await database.select({ deletedAt: users.deletedAt }).from(users).where(eq(users.id, game.ownerId)).limit(1);
  const isOwner = viewerId === game.ownerId;
  if (!owner || (owner.deletedAt && !isOwner)) return null;
  const build = await publishedBuildFor(game, database);
  return {
    id: game.id,
    title: game.title,
    pitch: game.pitch,
    visibility: game.visibility,
    isOwner,
    build:
      build && game.publishedAt
        ? { src: `${contentBase(game.id, build.contentKey)}index.html`, version: build.version, publishedAt: game.publishedAt.toISOString() }
        : null,
  };
}

const KEY = /^[A-Za-z0-9_-]{16,64}$/;

export function contentPath(segments: string[] | undefined): string | null {
  if (!segments || segments.length === 0) return "index.html";
  for (const part of segments) {
    if (!part || part === "." || part === ".." || part.includes("/") || part.includes("\\") || part.includes("\0")) return null;
  }
  return segments.join("/");
}

export async function buildFile(
  gameId: string,
  contentKey: string,
  path: string,
  database: Executor = db(),
): Promise<{ data: Uint8Array; path: string } | null> {
  if (!isUuid(gameId) || !KEY.test(contentKey)) return null;
  const [row] = await database
    .select({ build: gameBuilds })
    .from(gameBuilds)
    .innerJoin(games, eq(games.publishedBuildId, gameBuilds.id))
    .innerJoin(users, eq(users.id, games.ownerId))
    .where(
      and(
        eq(gameBuilds.contentKey, contentKey),
        eq(gameBuilds.gameId, gameId),
        eq(games.id, gameId),
        isNull(games.deletedAt),
        isNull(users.deletedAt),
      ),
    )
    .limit(1);
  if (!row) return null;
  const file = row.build.files.find((f) => f.path === path);
  if (!file) return null;
  const data = await buildStorage().get(buildFileKey(gameId, row.build.id, file.path));
  return data ? { data, path: file.path } : null;
}

const README = `This is a static build of a game made with GameSmith.

Upload everything in this folder to any static web host (Netlify, GitHub
Pages, Cloudflare Pages, an S3 bucket, nginx...) and open index.html there.

Opening index.html straight from your disk won't work: browsers block the
game's scripts on file:// pages. To try it locally, run a tiny web server in
this folder, for example:  npx serve .
`;

export async function downloadPlayableZip(
  userId: string,
  gameId: string,
  database: Database = db(),
): Promise<{ filename: string; data: Buffer }> {
  return withGameLock(
    userId,
    gameId,
    async (tx, game) => {
      const entries = await buildFiles(runSandbox(), game, tx);
      const name = `${archiveName(game.title)}-playable`;
      const now = new Date();
      const files = [...entries, { path: "README.txt", dir: false, data: Buffer.from(README), mtime: now }];
      return { filename: `${name}.zip`, data: writeZip(files, name) };
    },
    database,
  );
}
