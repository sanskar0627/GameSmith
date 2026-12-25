import "server-only";

import { db, type Database } from "@/lib/db";
import { saveVersion } from "@/lib/server/games/versions";
import { listGameFiles, readGameFile, writeGameFile } from "@/lib/server/sandbox/service";
import type { GameVersion } from "@/lib/games/types";
import { OVERRIDES_FILE, type ObjectOverride, type ObjectOverrides, type TunableEdit, type TunableFile } from "@/lib/tweaks/types";

import {
  applyTunableEdits,
  isTunableCandidate,
  locateName,
  mentionsTunables,
  parseTunables,
  TUNABLE_FILE_NAMES,
  TunableError,
  type NameLocation,
} from "./tunables";

const MAX_SCANNED_FILES = 60;
const MAX_SCANNED_BYTES = 200_000;
const MAX_OVERRIDE_NAMES = 200;
const READ_CONCURRENCY = 6;

const decoder = new TextDecoder();
const encoder = new TextEncoder();

async function sourceFiles(userId: string, gameId: string, database: Database) {
  const listing = await listGameFiles(userId, gameId, database);
  const candidates = listing
    .filter((f) => isTunableCandidate(f.path) && f.size <= MAX_SCANNED_BYTES)
    .sort((a, b) => Number(TUNABLE_FILE_NAMES.has(b.path.split("/").pop() ?? "")) - Number(TUNABLE_FILE_NAMES.has(a.path.split("/").pop() ?? "")))
    .slice(0, MAX_SCANNED_FILES);
  const files = await readAll(userId, gameId, candidates.map((f) => f.path), database);
  return { files, hasOverrides: listing.some((f) => f.path === OVERRIDES_FILE) };
}

async function readAll(userId: string, gameId: string, paths: string[], database: Database) {
  const files: { path: string; source: string }[] = new Array(paths.length);
  let next = 0;
  const worker = async () => {
    while (next < paths.length) {
      const index = next++;
      const path = paths[index]!;
      files[index] = { path, source: decoder.decode(await readGameFile(userId, gameId, path, database)) };
    }
  };
  await Promise.all(Array.from({ length: Math.min(READ_CONCURRENCY, paths.length) }, worker));
  return files;
}

export function parseOverrides(text: string): ObjectOverrides {
  try {
    const value = JSON.parse(text) as unknown;
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return value as ObjectOverrides;
  } catch {
    return {};
  }
}

export function mergeOverrides(current: ObjectOverrides, changes: ObjectOverrides): ObjectOverrides {
  const next: ObjectOverrides = {};
  for (const [name, value] of Object.entries(current)) Object.defineProperty(next, name, { value, enumerable: true, writable: true, configurable: true });
  for (const [name, change] of Object.entries(changes)) {
    const before: ObjectOverride = (Object.hasOwn(next, name) ? next[name] : undefined) ?? {};
    const merged: ObjectOverride = { ...before };
    if (change.scale !== undefined) merged.scale = Number(((before.scale ?? 1) * change.scale).toPrecision(6));
    if (change.color !== undefined) merged.color = change.color;
    if (change.hidden !== undefined) merged.hidden = change.hidden;
    if (change.copies?.length) merged.copies = [...(before.copies ?? []), ...change.copies].slice(-50);
    if (merged.scale !== undefined && Math.abs(merged.scale - 1) < 1e-6) delete merged.scale;
    Object.defineProperty(next, name, { value: merged, enumerable: true, writable: true, configurable: true });
  }
  if (Object.keys(next).length > MAX_OVERRIDE_NAMES) throw new TunableError(400, "Too many object changes in one game.");
  return next;
}

export type TweakState = { files: TunableFile[]; overrides: ObjectOverrides };

export async function loadTweaks(userId: string, gameId: string, database: Database = db()): Promise<TweakState> {
  const { files, hasOverrides } = await sourceFiles(userId, gameId, database);
  const out: TunableFile[] = [];
  for (const { path, source } of files) {
    const base = path.split("/").pop() ?? path;
    if (!TUNABLE_FILE_NAMES.has(base) && !mentionsTunables(source)) continue;
    const tunables = parseTunables(path, source);
    if (tunables.length) out.push({ path, tunables });
  }
  out.sort((a, b) => rank(a.path) - rank(b.path) || a.path.localeCompare(b.path));
  const overrides = hasOverrides ? parseOverrides(decoder.decode(await readGameFile(userId, gameId, OVERRIDES_FILE, database))) : {};
  return { files: out, overrides };
}

function rank(path: string): number {
  if (path.endsWith("/tunables.ts")) return 0;
  if (path.endsWith("/config.ts")) return 1;
  if (path.endsWith("/theme.ts")) return 2;
  return 3;
}

export async function locateObject(
  userId: string,
  gameId: string,
  name: string,
  preferFile: string | undefined,
  database: Database = db(),
): Promise<NameLocation | null> {
  if (preferFile && isTunableCandidate(preferFile)) {
    try {
      const [hinted] = await readAll(userId, gameId, [preferFile], database);
      const found = hinted ? locateName([hinted], name) : null;
      if (found) return found;
    } catch {
      return locateName((await sourceFiles(userId, gameId, database)).files, name);
    }
  }
  const { files } = await sourceFiles(userId, gameId, database);
  return locateName(files, name, preferFile);
}

export type TweakSave = { edits: TunableEdit[]; objects: ObjectOverrides; label?: string };

export function tweakLabel(save: TweakSave): string {
  if (save.label?.trim()) return save.label.trim();
  const values = save.edits.length;
  const objects = Object.keys(save.objects).length;
  const parts = [values ? `${values} ${values === 1 ? "value" : "values"}` : "", objects ? `${objects} ${objects === 1 ? "object" : "objects"}` : ""].filter(Boolean);
  return `Tweaked ${parts.join(" and ")}`;
}

export async function saveTweaks(userId: string, gameId: string, save: TweakSave, database: Database = db()): Promise<GameVersion> {
  if (save.edits.length === 0 && Object.keys(save.objects).length === 0) throw new TunableError(400, "Nothing to save yet.");
  const byFile = new Map<string, TunableEdit[]>();
  for (const edit of save.edits) {
    if (!isTunableCandidate(edit.file)) throw new TunableError(400, "That file can't be tweaked.");
    byFile.set(edit.file, [...(byFile.get(edit.file) ?? []), edit]);
  }
  const writes: { path: string; text: string }[] = [];
  for (const [path, edits] of byFile) {
    const source = decoder.decode(await readGameFile(userId, gameId, path, database));
    writes.push({ path, text: applyTunableEdits(path, source, edits) });
  }
  if (Object.keys(save.objects).length) {
    let current: ObjectOverrides = {};
    const listing = await listGameFiles(userId, gameId, database);
    if (listing.some((f) => f.path === OVERRIDES_FILE)) {
      current = parseOverrides(decoder.decode(await readGameFile(userId, gameId, OVERRIDES_FILE, database)));
    }
    writes.push({ path: OVERRIDES_FILE, text: `${JSON.stringify(mergeOverrides(current, save.objects), null, 2)}\n` });
  }
  for (const write of writes) await writeGameFile(userId, gameId, write.path, encoder.encode(write.text), database);
  return saveVersion(userId, gameId, tweakLabel(save), database);
}
