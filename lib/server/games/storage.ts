import "server-only";

import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

import { serverEnv } from "@/lib/env";

export interface BuildStorage {
  put(key: string, body: Uint8Array): Promise<void>;
  get(key: string): Promise<Uint8Array | null>;
  deletePrefix(prefix: string): Promise<void>;
}

export function buildFileKey(gameId: string, buildId: string, filePath: string): string {
  return `${gameId}/${buildId}/${filePath}`;
}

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

export function setBuildStorageForTests(storage: BuildStorage | null) {
  override = storage;
}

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
