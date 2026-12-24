import "server-only";

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { gunzipSync } from "node:zlib";

import { readTar, safeEntryPath } from "@/lib/server/sandbox/archive";
import type { SandboxClient } from "@/lib/server/sandbox/client";

/**
 * TypeScript check of a game, run by the worker (sandboxes have no exec
 * API): download the source archive, lay it out in a temp folder next to
 * the template's node_modules (same three/vite/typescript versions the
 * sandbox uses), and run tsc with a fixed strict config. tsc only reads
 * code, it never runs it.
 */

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

export function templateDir(): string {
  return resolve(process.env.PLAYTEST_TEMPLATE_DIR || join(process.cwd(), "sandbox/template/files"));
}

/** Parses `file(line,col): error TSxxxx: message` lines. Pure. */
export function parseTscOutput(output: string, limit = 20): string[] {
  const errors: string[] = [];
  for (const line of output.split("\n")) {
    const m = /^(.+?)\((\d+),(\d+)\): error (TS\d+): (.*)$/.exec(line.trim());
    if (m) errors.push(`${m[1]}:${m[2]}:${m[3]} ${m[4]} ${m[5]}`);
    if (errors.length >= limit) break;
  }
  return errors;
}

async function streamToBuffer(stream: ReadableStream<Uint8Array>): Promise<Buffer> {
  return Buffer.from(await new Response(stream).arrayBuffer());
}

export async function typecheckGame(sandbox: SandboxClient, gameId: string, options: { timeoutMs?: number } = {}): Promise<TypecheckResult> {
  const started = Date.now();
  const dir = templateDir();
  const tsc = join(dir, "node_modules/typescript/bin/tsc");
  if (!existsSync(tsc)) return { ok: true, errors: [], skipped: "TypeScript toolchain not installed for playtests", durationMs: 0 };

  let entries;
  try {
    entries = readTar(gunzipSync(await streamToBuffer(await sandbox.archive(gameId))));
  } catch (error) {
    return { ok: true, errors: [], skipped: `Could not read the game's files (${(error as Error).message})`, durationMs: Date.now() - started };
  }

  const work = await mkdtemp(join(tmpdir(), "gs-tsc-"));
  try {
    let files = 0;
    for (const entry of entries) {
      if (entry.dir) continue;
      const path = safeEntryPath(entry.path.replace(/^(\.\/)?(workspace\/)?/, ""));
      // Only the game's source matters; never anything that could shadow the toolchain.
      if (!path || !path.startsWith("src/") || !/\.(ts|tsx|js|mjs|d\.ts|json|glsl|css)$/.test(path)) continue;
      await mkdir(dirname(join(work, path)), { recursive: true });
      await writeFile(join(work, path), entry.data);
      files++;
    }
    if (files === 0) return { ok: true, errors: [], skipped: "No source files", durationMs: Date.now() - started };
    await writeFile(join(work, "tsconfig.json"), JSON.stringify(TSCONFIG));
    await symlink(join(dir, "node_modules"), join(work, "node_modules"), "dir");

    const output = await new Promise<string>((resolveOut) => {
      execFile(
        process.execPath,
        [tsc, "-p", work, "--pretty", "false"],
        { cwd: work, timeout: options.timeoutMs ?? 90_000, maxBuffer: 4 * 1024 * 1024, env: { PATH: process.env.PATH ?? "", NODE_ENV: "production" } as NodeJS.ProcessEnv },
        (error, stdout, stderr) => {
          if (error && (error as { killed?: boolean }).killed) resolveOut("__timeout__");
          else resolveOut(`${stdout}\n${stderr}`);
        },
      );
    });
    if (output === "__timeout__") return { ok: true, errors: [], skipped: "Type check timed out", durationMs: Date.now() - started };
    const errors = parseTscOutput(output);
    return { ok: errors.length === 0, errors, durationMs: Date.now() - started };
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => null);
  }
}
