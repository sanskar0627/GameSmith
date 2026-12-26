import "server-only";

import { gunzipSync } from "node:zlib";

import { db, type Executor } from "@/lib/db";
import { sandboxes } from "@/lib/db/schema";
import { serverEnv } from "@/lib/env";
import { reportError } from "@/lib/observability/report";
import { requireGameAccessFor } from "@/lib/server/games/access";
import { withGameEditLock } from "@/lib/server/games/lock";
import { RateLimiter } from "@/lib/server/rate-limit";

import { archiveName, readTar, writeZip, type ArchiveEntry } from "./archive";
import { SandboxClient, SandboxError, type SandboxFile } from "./client";

export class SandboxNotConfiguredError extends Error {
  constructor() {
    super("Sandboxes aren't set up on this server yet.");
    this.name = "SandboxNotConfiguredError";
  }
}

export const MAX_FILE_BYTES = 2 * 1024 * 1024;

const MAX_ARCHIVE_BYTES = 110 * 1024 * 1024;

const LOCKED_FILES = new Set(["package.json"]);

export function normalizeFilePath(raw: string): string {
  const parts = raw.trim().split("/").filter((p) => p !== "" && p !== ".");
  if (parts.length === 0 || parts.some((p) => p === "..") || raw.includes("\\") || /[\u0000-\u001f\u007f]/.test(raw) || !raw.isWellFormed()) {
    throw new SandboxError(400, "That isn't a valid file path.");
  }
  return parts.join("/");
}

function assertUnlocked(path: string) {
  if (LOCKED_FILES.has(path)) {
    throw new SandboxError(409, `${path} can't be deleted or renamed: the game needs it to run.`);
  }
}

let override: SandboxClient | null = null;
export function setSandboxClientForTests(client: SandboxClient | null) {
  override = client;
}

function client(): SandboxClient {
  if (override) return override;
  const env = serverEnv();
  if (!env.SANDBOX_MANAGER_URL || !env.SANDBOX_MANAGER_TOKEN) throw new SandboxNotConfiguredError();
  return new SandboxClient(env.SANDBOX_MANAGER_URL, env.SANDBOX_MANAGER_TOKEN);
}

export function runSandbox(): SandboxClient {
  return client();
}

export type SandboxAvailability = "ok" | "offline" | "unconfigured";

export async function sandboxAvailability(): Promise<SandboxAvailability> {
  if (!sandboxesConfigured()) return "unconfigured";
  return (await client().reachable()) ? "ok" : "offline";
}

export function sandboxesConfigured(): boolean {
  const env = serverEnv();
  return Boolean(override || (env.SANDBOX_MANAGER_URL && env.SANDBOX_MANAGER_TOKEN));
}

function previewUrl(previewPath: string): string {
  const origin = serverEnv().SANDBOX_PREVIEW_ORIGIN ?? "http://localhost:4101";
  return `${origin.replace(/\/$/, "")}${previewPath}`;
}

export type SandboxView = { running: false } | { running: true; previewUrl: string; startedAt: string };

const starts = new RateLimiter({ name: "sandbox-start", limit: 30, windowMs: 10 * 60_000 });

export async function recordSandbox(gameId: string, status: "running" | "stopped", database: Executor = db()) {
  return record(gameId, status, database);
}

async function record(gameId: string, status: "running" | "stopped", database: Executor) {
  const now = new Date();
  const times = status === "running" ? { startedAt: now } : { stoppedAt: now };
  await database
    .insert(sandboxes)
    .values({ gameId, status, ...times })
    .onConflictDoUpdate({ target: sandboxes.gameId, set: { status, ...times } });
}

export async function startSandbox(userId: string, gameId: string, database: Executor = db()): Promise<SandboxView> {
  await requireGameAccessFor(gameId, userId, "write", database);
  if (!(await starts.take(userId))) throw new SandboxError(429, "Too many sandbox starts. Try again in a few minutes.");
  const status = await client().start(gameId);
  if (!status.running) throw new SandboxError(502, "The sandbox did not start.");
  await record(gameId, "running", database);
  return { running: true, previewUrl: previewUrl(status.previewPath), startedAt: new Date(status.startedAt).toISOString() };
}

export async function stopSandbox(userId: string, gameId: string, database: Executor = db()): Promise<SandboxView> {
  await requireGameAccessFor(gameId, userId, "write", database);
  await client().stop(gameId);
  await record(gameId, "stopped", database);
  return { running: false };
}

export async function getSandbox(userId: string, gameId: string, database: Executor = db()): Promise<SandboxView> {
  await requireGameAccessFor(gameId, userId, "write", database);
  const status = await client().status(gameId);
  return status.running
    ? { running: true, previewUrl: previewUrl(status.previewPath), startedAt: new Date(status.startedAt).toISOString() }
    : { running: false };
}

async function awake(userId: string, gameId: string, database: Executor) {
  await requireGameAccessFor(gameId, userId, "write", database);
  const c = client();
  const status = await c.status(gameId);
  if (!status.running) {
    if (!(await starts.take(userId))) throw new SandboxError(429, "Too many sandbox starts. Try again in a few minutes.");
    await c.start(gameId);
    await record(gameId, "running", database);
  }
  return c;
}

export async function listGameFiles(userId: string, gameId: string, database: Executor = db()): Promise<SandboxFile[]> {
  return (await awake(userId, gameId, database)).listFiles(gameId);
}

export async function readGameFile(userId: string, gameId: string, path: string, database: Executor = db()) {
  const target = normalizeFilePath(path);
  return (await awake(userId, gameId, database)).readFile(gameId, target);
}

export async function readGameFiles(
  userId: string,
  gameId: string,
  paths: string[],
  options: { concurrency?: number } = {},
  database: Executor = db(),
): Promise<Uint8Array[]> {
  const targets = paths.map(normalizeFilePath);
  const c = await awake(userId, gameId, database);
  const out: Uint8Array[] = new Array(targets.length);
  let next = 0;
  const worker = async () => {
    while (next < targets.length) {
      const index = next++;
      out[index] = await c.readFile(gameId, targets[index]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(1, options.concurrency ?? 6), targets.length) }, worker));
  return out;
}

export async function writeGameFile(
  userId: string,
  gameId: string,
  path: string,
  data: Uint8Array,
  database: Executor = db(),
) {
  const target = normalizeFilePath(path);
  if (data.byteLength > MAX_FILE_BYTES) throw new SandboxError(413, "File too large");
  await withGameEditLock(userId, gameId, async (tx) => (await awake(userId, gameId, tx)).writeFile(gameId, target, data), database);
}

export async function deleteGameFile(userId: string, gameId: string, path: string, database: Executor = db()) {
  const target = normalizeFilePath(path);
  assertUnlocked(target);
  await withGameEditLock(userId, gameId, async (tx) => (await awake(userId, gameId, tx)).deleteFile(gameId, target), database);
}

export async function renameGameFile(
  userId: string,
  gameId: string,
  from: string,
  to: string,
  database: Executor = db(),
): Promise<string> {
  const source = normalizeFilePath(from);
  const target = normalizeFilePath(to);
  assertUnlocked(source);
  if (source === target) return target;
  return withGameEditLock(
    userId,
    gameId,
    async (tx) => {
      const c = await awake(userId, gameId, tx);
      const files = await c.listFiles(gameId);
      if (!files.some((f) => f.path === source)) throw new SandboxError(404, "File not found");
      if (files.some((f) => f.path === target)) throw new SandboxError(409, "A file with that name already exists.");
      if (files.some((f) => f.path.startsWith(`${target}/`))) throw new SandboxError(409, "A folder with that name already exists.");
      const data = await c.readFile(gameId, source);
      await c.writeFile(gameId, target, data);
      await c.deleteFile(gameId, source);
      return target;
    },
    database,
  );
}

export async function readTarGz(stream: ReadableStream<Uint8Array>): Promise<ArchiveEntry[]> {
  const gz = await readAll(stream, MAX_ARCHIVE_BYTES);
  let tar: Buffer;
  try {
    tar = gunzipSync(gz, { maxOutputLength: MAX_ARCHIVE_BYTES });
  } catch {
    throw new SandboxError(502, "The game's files could not be read.");
  }
  return readTar(tar);
}

async function readAll(stream: ReadableStream<Uint8Array>, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > limit) throw new SandboxError(413, "This game is too large to download.");
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

export async function downloadGameZip(
  userId: string,
  gameId: string,
  database: Executor = db(),
): Promise<{ filename: string; data: Buffer }> {
  const game = await requireGameAccessFor(gameId, userId, "write", database);
  let archive: ReadableStream<Uint8Array>;
  try {
    archive = await client().archive(gameId);
  } catch (error) {
    if (!(error instanceof SandboxError) || error.status !== 404) throw error;
    archive = await (await awake(userId, gameId, database)).archive(gameId);
  }
  const name = archiveName(game.title);
  return { filename: `${name}.zip`, data: writeZip(await readTarGz(archive), name) };
}

export async function copyGameFiles(fromGameId: string, toGameId: string, versionSnapshots: string[] = []): Promise<boolean> {
  if (!sandboxesConfigured()) return false;
  try {
    const c = client();
    if ((await c.status(fromGameId)).running) await c.snapshot(fromGameId, "latest");
    const names = ["latest", ...versionSnapshots.filter((n) => n !== "latest")];
    const result = await c.copySnapshot(fromGameId, toGameId, names);
    return result.names ? result.names.includes("latest") : result.copied;
  } catch (error) {
    console.error("[sandbox] copying files for a duplicate failed", error);
    void reportError(error, { source: "sandbox", tags: { kind: "duplicate-copy", gameId: fromGameId } });
    return false;
  }
}
