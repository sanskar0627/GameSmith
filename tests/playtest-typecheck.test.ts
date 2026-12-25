import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { typecheckCacheRoot, typecheckGame } from "@/lib/server/agent/playtest/typecheck";
import { writeTarGz } from "@/lib/server/sandbox/archive";
import type { SandboxClient } from "@/lib/server/sandbox/client";

function sandboxWith(files: () => Record<string, string>): SandboxClient {
  return {
    archive: async () =>
      new Response(new Uint8Array(writeTarGz(Object.entries(files()).map(([path, content]) => ({ path, dir: false, data: Buffer.from(content), mtime: new Date() }))))).body!,
  } as unknown as SandboxClient;
}

describe("typecheckGame", () => {
  it("keeps an incremental build per game and still reports errors in files that did not change", { timeout: 120_000 }, async () => {
    const gameId = randomUUID();
    let files: Record<string, string> = {
      "src/main.ts": "import { speed } from './game/config';\nexport const run = (): number => speed * 2;\n",
      "src/game/config.ts": "export const speed: number = 4;\n",
    };
    const sandbox = sandboxWith(() => files);

    const clean = await typecheckGame(sandbox, gameId);
    expect(clean.skipped).toBeUndefined();
    expect(clean.ok).toBe(true);
    expect(existsSync(join(typecheckCacheRoot(), gameId, ".tsbuildinfo"))).toBe(true);
    expect(existsSync(join(typecheckCacheRoot(), "seed.tsbuildinfo"))).toBe(true);

    files = { ...files, "src/game/config.ts": "export const speed: number = 'fast';\n" };
    const broken = await typecheckGame(sandbox, gameId);
    expect(broken.ok).toBe(false);
    expect(broken.errors[0]).toMatch(/^src\/game\/config\.ts:1:14 TS2322/);

    files = { ...files, "src/main.ts": "import { speed } from './game/config';\nexport const run = (): number => Number(speed) * 3;\n" };
    const stillBroken = await typecheckGame(sandbox, gameId);
    expect(stillBroken.ok).toBe(false);
    expect(stillBroken.errors.join("\n")).toContain("src/game/config.ts:1:14 TS2322");

    files = { "src/main.ts": "export const run = (): number => 1;\n" };
    const removed = await typecheckGame(sandbox, gameId);
    expect(removed.ok).toBe(true);
    expect(existsSync(join(typecheckCacheRoot(), gameId, "src/game/config.ts"))).toBe(false);
  });

  it("starts a new game from the shared seed and checks its own files", { timeout: 120_000 }, async () => {
    const warm = sandboxWith(() => ({ "src/main.ts": "export const a: number = 1;\n" }));
    await typecheckGame(warm, randomUUID());
    const gameId = randomUUID();
    const result = await typecheckGame(sandboxWith(() => ({ "src/main.ts": "export const b: string = 2;\n" })), gameId);
    expect(result.ok).toBe(false);
    expect(result.errors[0]).toMatch(/^src\/main\.ts:1:14 TS2322/);
  });
});
