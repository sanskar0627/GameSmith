import "server-only";

import { and, eq, max } from "drizzle-orm";

import { db, type Database, type Executor } from "@/lib/db";
import { gameVersions, games, type Game, type GameVersionRow } from "@/lib/db/schema";
import type { GameVersion } from "@/lib/games/types";
import { syncKit } from "@/lib/server/agent/kit-sync";
import type { ArchiveEntry } from "@/lib/server/sandbox/archive";
import { SandboxError, type SandboxClient } from "@/lib/server/sandbox/client";
import { normalizeFilePath, readTarGz, recordSandbox, runSandbox } from "@/lib/server/sandbox/service";

import { requireGameAccessFor } from "./access";
import { withGameLock } from "./lock";
import { toGameVersion } from "./queries";

/**
 * Version history: saving the current files as a version, looking at an
 * old version's files, and restoring one.
 *
 * Every version with a snapshot (`v<n>` in the sandbox manager's snapshot
 * store) can be restored. Restoring never rewrites history: the old files
 * come back as a NEW version ("Restored v2"), and if the workspace had
 * changes that were never saved as a version, those are saved first.
 */

export class VersionError extends Error {
  constructor(
    readonly status: 404 | 409 | 422,
    message: string,
  ) {
    super(message);
    this.name = "VersionError";
  }
}

export type FileDiff = { path: string; status: "added" | "removed" | "changed"; added: number; removed: number };
export type VersionDiff = { files: FileDiff[]; added: number; removed: number; changed: number };
export type VersionFile = { path: string; size: number };
export type VersionDetail = {
  version: GameVersion;
  files: VersionFile[];
  /** Against the previous restorable version; null for the first one. */
  diff: VersionDiff | null;
  comparedTo: number | null;
};

const LABEL_MAX = 60;
const snapshotName = (n: number) => `v${n}`;

/* --- Diffs ----------------------------------------------------------------- */

type FileMap = Map<string, Buffer>;

export function fileMap(entries: ArchiveEntry[]): FileMap {
  return new Map(entries.filter((e) => !e.dir).map((e) => [e.path, e.data]));
}

function isText(data: Buffer) {
  return !data.includes(0);
}

/** Lines added and removed, by multiset difference (cheap; good enough for a summary). */
export function lineChange(before: string, after: string): { added: number; removed: number } {
  const count = new Map<string, number>();
  for (const line of before.split("\n")) count.set(line, (count.get(line) ?? 0) + 1);
  let added = 0;
  for (const line of after.split("\n")) {
    const n = count.get(line) ?? 0;
    if (n > 0) count.set(line, n - 1);
    else added++;
  }
  let removed = 0;
  for (const n of count.values()) removed += n;
  return { added, removed };
}

export function diffFiles(before: FileMap, after: FileMap): VersionDiff {
  const files: FileDiff[] = [];
  const lines = (data: Buffer) => (isText(data) ? data.toString("utf8").split("\n").length : 0);
  for (const [path, data] of after) {
    const old = before.get(path);
    if (!old) files.push({ path, status: "added", added: lines(data), removed: 0 });
    else if (!old.equals(data)) {
      const change = isText(old) && isText(data) ? lineChange(old.toString("utf8"), data.toString("utf8")) : { added: 0, removed: 0 };
      files.push({ path, status: "changed", ...change });
    }
  }
  for (const [path, data] of before) {
    if (!after.has(path)) files.push({ path, status: "removed", added: 0, removed: lines(data) });
  }
  files.sort((a, b) => a.path.localeCompare(b.path));
  return {
    files,
    added: files.filter((f) => f.status === "added").length,
    removed: files.filter((f) => f.status === "removed").length,
    changed: files.filter((f) => f.status === "changed").length,
  };
}

/* --- Reads ----------------------------------------------------------------- */

async function snapshotFiles(sandbox: SandboxClient, gameId: string, name: string): Promise<FileMap> {
  try {
    return fileMap(await readTarGz(await sandbox.snapshotArchive(gameId, name)));
  } catch (error) {
    if (error instanceof SandboxError && error.status === 404) {
      throw new VersionError(409, "The saved files for this version are missing.");
    }
    throw error;
  }
}

async function liveFiles(sandbox: SandboxClient, gameId: string): Promise<FileMap> {
  return fileMap(await readTarGz(await sandbox.archive(gameId)));
}

async function versionRow(gameId: string, number: number, database: Executor): Promise<GameVersionRow> {
  if (!Number.isInteger(number) || number < 1) throw new VersionError(404, "That version doesn't exist.");
  const [row] = await database
    .select()
    .from(gameVersions)
    .where(and(eq(gameVersions.gameId, gameId), eq(gameVersions.number, number)))
    .limit(1);
  if (!row) throw new VersionError(404, "That version doesn't exist.");
  return row;
}

/** The newest version before `number` that has saved files. */
async function previousRestorable(gameId: string, number: number, database: Executor): Promise<GameVersionRow | null> {
  const rows = await database.select().from(gameVersions).where(eq(gameVersions.gameId, gameId));
  return (
    rows
      .filter((r) => r.number < number && r.snapshotKey)
      .sort((a, b) => b.number - a.number)[0] ?? null
  );
}

/** An old version's file list and what changed since the version before it. Owner only. */
export async function versionDetail(
  userId: string,
  gameId: string,
  number: number,
  database: Executor = db(),
): Promise<VersionDetail> {
  const game = await requireGameAccessFor(gameId, userId, "write", database);
  const row = await versionRow(game.id, number, database);
  if (!row.snapshotKey) return { version: toGameVersion(row), files: [], diff: null, comparedTo: null };
  const sandbox = runSandbox();
  const files = await snapshotFiles(sandbox, game.id, row.snapshotKey);
  const previous = await previousRestorable(game.id, number, database);
  let diff: VersionDiff | null = null;
  if (previous?.snapshotKey) {
    try {
      diff = diffFiles(await snapshotFiles(sandbox, game.id, previous.snapshotKey), files);
    } catch (error) {
      if (!(error instanceof VersionError)) throw error;
    }
  }
  return {
    version: toGameVersion(row),
    files: [...files].map(([path, data]) => ({ path, size: data.length })).sort((a, b) => a.path.localeCompare(b.path)),
    diff,
    comparedTo: diff ? previous!.number : null,
  };
}

/** One file of an old version, for read-only viewing. Owner only. */
export async function versionFile(
  userId: string,
  gameId: string,
  number: number,
  path: string,
  database: Executor = db(),
): Promise<Buffer> {
  const game = await requireGameAccessFor(gameId, userId, "write", database);
  const row = await versionRow(game.id, number, database);
  if (!row.snapshotKey) throw new VersionError(404, "This version has no saved files.");
  const data = (await snapshotFiles(runSandbox(), game.id, row.snapshotKey)).get(normalizeFilePath(path));
  if (!data) throw new VersionError(404, "That file isn't in this version.");
  return data;
}

/* --- Writes (all under the game lock) -------------------------------------- */

async function nextNumber(gameId: string, tx: Executor): Promise<number> {
  const [row] = await tx.select({ n: max(gameVersions.number) }).from(gameVersions).where(eq(gameVersions.gameId, gameId));
  return (row?.n ?? 0) + 1;
}

/** Starts the sandbox if it is asleep (its files are in its volume or latest snapshot). */
async function ensureRunning(sandbox: SandboxClient, game: Game, tx: Executor) {
  if (!(await sandbox.status(game.id)).running) {
    await sandbox.start(game.id);
    await recordSandbox(game.id, "running", tx);
  }
}

async function insertVersion(
  tx: Executor,
  game: Game,
  values: { number: number; label: string; prompt: string; filesChanged: number },
): Promise<GameVersionRow> {
  const [row] = await tx
    .insert(gameVersions)
    .values({ gameId: game.id, status: "ready", snapshotKey: snapshotName(values.number), ...values, label: values.label.slice(0, LABEL_MAX) })
    .returning();
  await tx.update(games).set({ currentVersion: values.number, status: "ready" }).where(eq(games.id, game.id));
  return row;
}

/** Files of the game's current version, or null when it has none saved. */
async function currentFiles(sandbox: SandboxClient, game: Game, tx: Executor): Promise<FileMap | null> {
  if (game.currentVersion < 1) return null;
  const [row] = await tx
    .select()
    .from(gameVersions)
    .where(and(eq(gameVersions.gameId, game.id), eq(gameVersions.number, game.currentVersion)))
    .limit(1);
  if (!row?.snapshotKey) return null;
  try {
    return await snapshotFiles(sandbox, game.id, row.snapshotKey);
  } catch (error) {
    if (error instanceof VersionError) return null;
    throw error;
  }
}

/** Saves the live files as a new version (the editor's "Save version"). */
export async function saveVersion(
  userId: string,
  gameId: string,
  label: string,
  database: Database = db(),
): Promise<GameVersion> {
  const clean = label.trim().replace(/\s+/g, " ").slice(0, LABEL_MAX) || "Saved by hand";
  return withGameLock(
    userId,
    gameId,
    async (tx, game) => {
      const sandbox = runSandbox();
      await ensureRunning(sandbox, game, tx);
      const live = await liveFiles(sandbox, game.id);
      const current = await currentFiles(sandbox, game, tx);
      const diff = current ? diffFiles(current, live) : null;
      if (diff && diff.files.length === 0) {
        throw new VersionError(409, `Nothing changed since v${game.currentVersion}.`);
      }
      const number = await nextNumber(game.id, tx);
      await sandbox.snapshot(game.id, snapshotName(number));
      const row = await insertVersion(tx, game, {
        number,
        label: clean,
        prompt: "Saved from the editor",
        filesChanged: diff ? diff.files.length : live.size,
      });
      return toGameVersion(row);
    },
    database,
  );
}

export type RestoreResult = {
  version: GameVersion;
  /** Unsaved changes that were kept as their own version first. */
  kept: GameVersion | null;
};

/**
 * Brings back version `number`'s files as a new version. The sandbox
 * restarts from the snapshot (so the preview link changes).
 */
export async function restoreVersion(
  userId: string,
  gameId: string,
  number: number,
  database: Database = db(),
): Promise<RestoreResult> {
  return withGameLock(
    userId,
    gameId,
    async (tx, game) => {
      const target = await versionRow(game.id, number, tx);
      if (!target.snapshotKey) throw new VersionError(409, "This version has no saved files, so it can't be restored.");
      const sandbox = runSandbox();
      const restored = await snapshotFiles(sandbox, game.id, target.snapshotKey);

      // Keep work that was never saved as a version.
      await ensureRunning(sandbox, game, tx);
      const live = await liveFiles(sandbox, game.id);
      const current = await currentFiles(sandbox, game, tx);
      let kept: GameVersionRow | null = null;
      if (!current || diffFiles(current, live).files.length > 0) {
        const keptNumber = await nextNumber(game.id, tx);
        await sandbox.snapshot(game.id, snapshotName(keptNumber));
        kept = await insertVersion(tx, game, {
          number: keptNumber,
          label: `Edits before restoring v${number}`,
          prompt: "Unsaved changes, kept automatically",
          filesChanged: current ? diffFiles(current, live).files.length : live.size,
        });
      }

      try {
        await sandbox.start(game.id, target.snapshotKey);
      } catch (error) {
        if (error instanceof SandboxError && error.status === 404) {
          throw new VersionError(409, "The saved files for this version are missing.");
        }
        throw error;
      }
      await recordSandbox(game.id, "running", tx);
      // An old version carries the kit of its day: bring it up to date (the kit is
      // backwards compatible), so the restored game runs like it did, minus old kit bugs.
      await syncKit(sandbox, game.id).catch((error) => console.error("[versions] kit sync failed", (error as Error)?.message));
      const restoredNumber = await nextNumber(game.id, tx);
      await sandbox.snapshot(game.id, snapshotName(restoredNumber));
      await sandbox.snapshot(game.id, "latest");
      const row = await insertVersion(tx, game, {
        number: restoredNumber,
        label: `Restored v${number}`,
        prompt: `Restore v${number}: ${target.label}`,
        filesChanged: diffFiles(live, restored).files.length,
      });
      return { version: toGameVersion(row), kept: kept ? toGameVersion(kept) : null };
    },
    database,
  );
}
