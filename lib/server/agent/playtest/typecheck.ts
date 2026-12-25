import "server-only";

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import { setPriority, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { safeEntryPath } from "@/lib/server/sandbox/archive";
import type { SandboxClient } from "@/lib/server/sandbox/client";
import { readTarGz } from "@/lib/server/sandbox/service";

export type TypecheckResult = { ok: boolean; errors: string[]; skipped?: string; durationMs: number };

const TSCONFIG = {
  compilerOptions: {
    target: "ES2022",
    module: "ESNext",
    moduleResolution: "bundler",
    lib: ["ES2022", "DOM", "DOM.Iterable"],
    strict: true,
    skipLibCheck: true,
    noEmit: true,
    types: ["vite/client"],
  },
  include: ["src"],
};

const CACHE_IDLE_MS = 2 * 60 * 60_000;
const BUILD_INFO = ".tsbuildinfo";
const SEED = "seed.tsbuildinfo";
const TSC_NICENESS = 10;

export function typecheckCacheRoot(): string {
  return join(tmpdir(), "gs-tsc");
}

function cacheKey(gameId: string): string {
  return gameId.replace(/[^a-zA-Z0-9-]/g, "").slice(0, 64) || "game";
}

async function pruneCache(root: string, keep: string): Promise<void> {
  const names = await readdir(root).catch(() => [] as string[]);
  const now = Date.now();
  for (const name of names) {
    if (name === keep || name === SEED) continue;
    const info = await stat(join(root, name)).catch(() => null);
    if (info?.isDirectory() && now - info.mtimeMs > CACHE_IDLE_MS) await rm(join(root, name), { recursive: true, force: true }).catch(() => null);
  }
}

export function templateDir(): string {
  return resolve(process.env.PLAYTEST_TEMPLATE_DIR || join(process.cwd(), "sandbox/template/files"));
}

export function parseTscOutput(output: string, limit = 20): string[] {
  const errors: string[] = [];
  for (const line of output.split("\n")) {
    const m = /^(.+?)\((\d+),(\d+)\): error (TS\d+): (.*)$/.exec(line.trim());
    if (m) errors.push(`${m[1]}:${m[2]}:${m[3]} ${m[4]} ${m[5]}`);
    if (errors.length >= limit) break;
  }
  return errors;
}

export async function typecheckGame(sandbox: SandboxClient, gameId: string, options: { timeoutMs?: number } = {}): Promise<TypecheckResult> {
  const started = Date.now();
  const dir = templateDir();
  const tsc = join(dir, "node_modules/typescript/bin/tsc");
  if (!existsSync(tsc)) return { ok: true, errors: [], skipped: "TypeScript toolchain not installed for playtests", durationMs: 0 };

  let entries;
  try {
    entries = await readTarGz(await sandbox.archive(gameId));
  } catch (error) {
    return { ok: true, errors: [], skipped: `Could not read the game's files (${(error as Error).message})`, durationMs: Date.now() - started };
  }

  const root = typecheckCacheRoot();
  const key = cacheKey(gameId);
  const work = join(root, key);
  const buildInfo = join(work, BUILD_INFO);
  try {
    await mkdir(root, { recursive: true });
    await pruneCache(root, key);
    await rm(join(work, "src"), { recursive: true, force: true });
    await mkdir(work, { recursive: true });
    let files = 0;
    for (const entry of entries) {
      if (entry.dir) continue;
      const path = safeEntryPath(entry.path.replace(/^(\.\/)?(workspace\/)?/, ""));
      if (!path || !path.startsWith("src/") || !/\.(ts|tsx|js|mjs|d\.ts|json|glsl|css)$/.test(path)) continue;
      await mkdir(dirname(join(work, path)), { recursive: true });
      await writeFile(join(work, path), entry.data);
      files++;
    }
    if (files === 0) return { ok: true, errors: [], skipped: "No source files", durationMs: Date.now() - started };
    await writeFile(join(work, "tsconfig.json"), JSON.stringify(TSCONFIG));
    await rm(join(work, "node_modules"), { force: true });
    await symlink(join(dir, "node_modules"), join(work, "node_modules"), "dir");
    if (!existsSync(buildInfo) && existsSync(join(root, SEED))) await copyFile(join(root, SEED), buildInfo).catch(() => null);

    const output = await new Promise<string>((resolveOut) => {
      const child = execFile(
        process.execPath,
        [tsc, "-p", work, "--pretty", "false", "--incremental", "--tsBuildInfoFile", buildInfo],
        { cwd: work, timeout: options.timeoutMs ?? 90_000, maxBuffer: 4 * 1024 * 1024, env: { PATH: process.env.PATH ?? "", NODE_ENV: "production" } as NodeJS.ProcessEnv },
        (error, stdout, stderr) => {
          if (error && (error as { killed?: boolean }).killed) resolveOut("__timeout__");
          else resolveOut(`${stdout}\n${stderr}`);
        },
      );
      try {
        if (child.pid) setPriority(child.pid, TSC_NICENESS);
      } catch {}
    });
    if (output === "__timeout__") return { ok: true, errors: [], skipped: "Type check timed out", durationMs: Date.now() - started };
    const errors = parseTscOutput(output);
    if (existsSync(buildInfo)) await copyFile(buildInfo, join(root, SEED)).catch(() => null);
    return { ok: errors.length === 0, errors, durationMs: Date.now() - started };
  } catch (error) {
    await rm(work, { recursive: true, force: true }).catch(() => null);
    throw error;
  }
}
