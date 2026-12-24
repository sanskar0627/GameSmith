import "server-only";

import { eq, sql } from "drizzle-orm";

import { db, type Executor } from "@/lib/db";
import { gameMemory } from "@/lib/db/schema";
import type { SandboxFile } from "@/lib/server/sandbox/client";
import { emptyNotes, NOTE_LIMITS, type FileMap, type GamePlan, type MemoryNotes } from "@/lib/workspace/plan";

import { isSummarizable, summarizeFile } from "./filemap";

export type ProjectMemory = {
  plan: GamePlan | null;
  fileMap: FileMap;
  notes: MemoryNotes;
  summary: string;
  summarizedCount: number;
};

export function emptyMemory(): ProjectMemory {
  return { plan: null, fileMap: {}, notes: emptyNotes(), summary: "", summarizedCount: 0 };
}

export async function loadMemory(gameId: string, database: Executor = db()): Promise<ProjectMemory> {
  const [row] = await database.select().from(gameMemory).where(eq(gameMemory.gameId, gameId)).limit(1);
  if (!row) return emptyMemory();
  return {
    plan: row.plan ?? null,
    fileMap: row.fileMap ?? {},
    notes: { ...emptyNotes(), ...(row.notes ?? {}) },
    summary: row.summary,
    summarizedCount: row.summarizedCount,
  };
}

export async function saveMemory(gameId: string, memory: ProjectMemory, database: Executor = db()): Promise<void> {
  const values = {
    plan: memory.plan,
    fileMap: memory.fileMap,
    notes: memory.notes,
    summary: memory.summary,
    summarizedCount: memory.summarizedCount,
  };
  await database
    .insert(gameMemory)
    .values({ gameId, ...values })
    .onConflictDoUpdate({ target: gameMemory.gameId, set: { ...values, updatedAt: sql`now()` } });
}

const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export function addNotes(notes: MemoryNotes, kind: keyof MemoryNotes, items: string[]): MemoryNotes {
  const list = notes[kind].slice();
  for (const raw of items) {
    const item = raw.replace(/\s+/g, " ").trim().slice(0, 200);
    if (!item) continue;
    const key = normalize(item);
    const existing = list.findIndex((n) => normalize(n) === key);
    if (existing >= 0) list.splice(existing, 1);
    list.push(item);
  }
  return { ...notes, [kind]: list.slice(-NOTE_LIMITS[kind]) };
}

export function removeNotes(notes: MemoryNotes, kind: keyof MemoryNotes, items: string[]): MemoryNotes {
  const keys = new Set(items.map(normalize));
  return { ...notes, [kind]: notes[kind].filter((n) => !keys.has(normalize(n))) };
}

const KIT = "src/kit/";
const MAX_REFRESH_READS = 30;

export async function refreshFileMap(
  map: FileMap,
  listing: SandboxFile[],
  read: (path: string) => Promise<string | null>,
): Promise<{ map: FileMap; reads: number }> {
  const next: FileMap = {};
  let reads = 0;
  for (const file of listing) {
    if (!isSummarizable(file.path)) continue;
    const known = map[file.path];
    if (file.path.startsWith(KIT)) {
      next[file.path] = known ?? { hash: "kit", lines: 0, summary: "GameSmith kit", size: file.size, mtime: file.mtime };
      continue;
    }
    if (known && known.size === file.size && (known.mtime === file.mtime || known.mtime === undefined)) {
      next[file.path] = { ...known, mtime: file.mtime };
      continue;
    }
    if (reads >= MAX_REFRESH_READS) {
      if (known) next[file.path] = known;
      continue;
    }
    const text = await read(file.path);
    reads++;
    if (text === null) continue;
    next[file.path] = { ...summarizeFile(file.path, text), size: file.size, mtime: file.mtime };
  }
  return { map: next, reads };
}

export function noteWrite(map: FileMap, path: string, content: string): FileMap {
  if (!isSummarizable(path)) return map;
  return { ...map, [path]: { ...summarizeFile(path, content), size: Buffer.byteLength(content) } };
}

export function noteDelete(map: FileMap, path: string): FileMap {
  const next = { ...map };
  delete next[path];
  return next;
}
