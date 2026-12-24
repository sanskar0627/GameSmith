import "server-only";

import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

import { serverEnv } from "@/lib/env";

/**
 * Durable storage for published builds. Today a folder on local disk (a
 * Docker volume in production); the interface is the shape of an object
 * store, so an R2/S3 implementation can replace it without touching callers.
 *
 * Keys look like `<gameId>/<buildId>/<file path>`. Every key is checked here,
 * whatever the caller, so a key can never leave the storage root.
 */
export interface BuildStorage {
  put(key: string, body: Uint8Array): Promise<void>;
  /** The object's bytes, or null when it doesn't exist. */
  get(key: string): Promise<Uint8Array | null>;
  /** Removes every object under `prefix/`. */
  deletePrefix(prefix: string): Promise<void>;
}

/** Key of one file of a published build: `<gameId>/<buildId>/<file path>`. */
export function buildFileKey(gameId: string, buildId: string, filePath: string): string {
  return `${gameId}/${buildId}/${filePath}`;
}

/** Throws unless `key` is a clean relative path (no `..`, `.`, empty segments, backslashes or control characters). */
export function assertKey(key: string): string {
  if (typeof key !== "string" || key.length === 0 || key.length > 1024) throw new RangeError("Invalid storage key");
  if (/[\\\u0000-\u001f\u007f]/.test(key)) throw new RangeError("Invalid storage key");
  const parts = key.split("/");
  if (parts.some((p) => p === "" || p === "." || p === ".." || p.length > 255)) throw new RangeError("Invalid storage key");
  return parts.join("/");
}

export class LocalDiskStorage implements BuildStorage {
  constructor(private readonly root: string) {}

  private file(key: string): string {
    const full = path.resolve(this.root, assertKey(key));
    // Belt and braces after assertKey.
    if (!full.startsWith(path.resolve(this.root) + path.sep)) throw new RangeError("Invalid storage key");
    return full;
  }

  async put(key: string, body: Uint8Array): Promise<void> {
    const target = this.file(key);
    await mkdir(path.dirname(target), { recursive: true });
    const temp = `${target}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(temp, body);
    await rename(temp, target);
  }

  async get(key: string): Promise<Uint8Array | null> {
    const target = this.file(key);
    try {
      if (!(await stat(target)).isFile()) return null;
      return new Uint8Array(await readFile(target));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  async deletePrefix(prefix: string): Promise<void> {
    await rm(this.file(prefix), { recursive: true, force: true });
  }
}

let override: BuildStorage | null = null;
let cached: BuildStorage | null = null;

/** Tests inject an in-memory or temp-folder store. */
export function setBuildStorageForTests(storage: BuildStorage | null) {
  override = storage;
}

/**
 * The configured store. Outside production a missing PUBLISH_STORAGE_DIR
 * falls back to `.data/published` in the working directory; production must
 * set it (to a mounted volume) so builds survive deploys.
 */
export function buildStorage(): BuildStorage {
  if (override) return override;
  if (cached) return cached;
  const env = serverEnv();
  let dir = env.PUBLISH_STORAGE_DIR;
  if (!dir) {
    if (env.NODE_ENV === "production") throw new Error("PUBLISH_STORAGE_DIR is not set. Point it at a persistent volume.");
    dir = path.join(process.cwd(), ".data", "published");
  }
  cached = new LocalDiskStorage(dir);
  return cached;
}
