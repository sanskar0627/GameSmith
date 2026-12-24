import "server-only";

import { and, eq } from "drizzle-orm";

import { db, type Executor } from "@/lib/db";
import { appProjects, gameBuilds, gameServices, gameVersions, type Game } from "@/lib/db/schema";
import type { SandboxClient } from "@/lib/server/sandbox/client";
import type { ArchiveEntry } from "@/lib/server/sandbox/archive";
import { readTarGz, runSandbox } from "@/lib/server/sandbox/service";
import type { ServicesConfig } from "@/lib/services/config";
import { detectServicesUsage, isGameSource, parseServicesUsage, sameUsage, type ServicesUsage } from "@/lib/services/usage";
import { derivedDataSafety } from "@/lib/ship/data-use";

const MAX_SOURCE_FILES = 400;

export function usageFromEntries(entries: ArchiveEntry[], config: ServicesConfig | null): ServicesUsage {
  const files = entries
    .filter((e) => !e.dir && isGameSource(e.path))
    .slice(0, MAX_SOURCE_FILES)
    .map((e) => ({ path: e.path, content: e.data.toString("utf8") }));
  return detectServicesUsage(files, config);
}

export async function liveSourceUsage(sandbox: SandboxClient, gameId: string, config: ServicesConfig | null): Promise<ServicesUsage> {
  return usageFromEntries(await readTarGz(await sandbox.archive(gameId)), config);
}

export async function storeServicesUsage(gameId: string, usage: ServicesUsage, database: Executor = db()): Promise<void> {
  await database.update(gameServices).set({ usage, updatedAt: new Date() }).where(eq(gameServices.gameId, gameId));
  await refreshUnreviewedDataSafety(gameId, usage, database);
}

export async function clearServicesUsage(gameId: string, database: Executor = db()): Promise<void> {
  await database.update(gameServices).set({ usage: null, updatedAt: new Date() }).where(eq(gameServices.gameId, gameId));
}

export async function refreshUnreviewedDataSafety(gameId: string, usage: ServicesUsage, database: Executor = db()): Promise<void> {
  const [project] = await database.select().from(appProjects).where(eq(appProjects.gameId, gameId)).limit(1);
  if (!project || project.privacy.updatedAt) return;
  if (sameUsage(project.dataSafety.services ?? null, usage)) return;
  await database
    .update(appProjects)
    .set({ dataSafety: derivedDataSafety(usage, project.dataSafety), updatedAt: new Date() })
    .where(eq(appProjects.gameId, gameId));
}

async function publishedVersionUsage(game: Game, config: ServicesConfig, database: Executor, sandbox: SandboxClient): Promise<ServicesUsage | null> {
  if (!game.publishedBuildId) return null;
  const [build] = await database.select({ version: gameBuilds.version }).from(gameBuilds).where(eq(gameBuilds.id, game.publishedBuildId)).limit(1);
  if (!build || build.version < 1) return null;
  const [version] = await database
    .select({ snapshotKey: gameVersions.snapshotKey })
    .from(gameVersions)
    .where(and(eq(gameVersions.gameId, game.id), eq(gameVersions.number, build.version)))
    .limit(1);
  if (!version?.snapshotKey) return null;
  return usageFromEntries(await readTarGz(await sandbox.snapshotArchive(game.id, version.snapshotKey)), config);
}

export async function publishedServicesUsage(game: Game, database: Executor = db(), sandbox?: SandboxClient): Promise<ServicesUsage | null> {
  if (!game.publishedBuildId) return null;
  const [row] = await database.select({ usage: gameServices.usage, config: gameServices.config }).from(gameServices).where(eq(gameServices.gameId, game.id)).limit(1);
  if (!row) return null;
  const stored = parseServicesUsage(row.usage);
  if (stored) return stored;
  try {
    const usage = await publishedVersionUsage(game, row.config, database, sandbox ?? runSandbox());
    if (usage) await storeServicesUsage(game.id, usage, database);
    return usage;
  } catch (error) {
    console.error("[services] could not read the published source", (error as Error)?.message);
    return null;
  }
}
