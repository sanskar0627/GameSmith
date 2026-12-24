import "server-only";

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { SandboxClient } from "@/lib/server/sandbox/client";

import bundled from "./kit.generated.json";
import { templateDir } from "./playtest/typecheck";

/**
 * Keeps each game's copy of the GameSmith kit (src/kit) in step with the
 * kit the prompt documents. A game created from an older sandbox image (or
 * restored from an old snapshot) would otherwise have an older kit, and the
 * agent would waste steps discovering that and rebuilding it by hand.
 *
 * src/kit/version.json records the kit's content hash. When it differs from
 * the worker's kit, every kit file is rewritten. The kit is GameSmith-owned
 * and backwards compatible (old exports stay), so games keep working.
 */

export const KIT_VERSION_FILE = "src/kit/version.json";

type Kit = { version: string; files: { path: string; content: string }[] };

let cached: Kit | null | undefined;

/**
 * The kit this server ships: the template source when it's on disk (development),
 * otherwise kit.generated.json. The app and worker images don't contain the
 * sandbox folder, so without the bundle no game's kit would ever be updated
 * there (scripts/brain/kit-version.mts writes both; a test keeps them in step).
 */
export function localKit(dir = templateDir()): Kit | null {
  if (cached !== undefined && dir === templateDir()) return cached;
  const kitDir = join(dir, "src/kit");
  if (!existsSync(kitDir)) return dir === templateDir() ? (cached = bundledKit()) : null;
  const files = readdirSync(kitDir)
    .filter((f) => f.endsWith(".ts"))
    .sort()
    .map((f) => ({ path: `src/kit/${f}`, content: readFileSync(join(kitDir, f), "utf8") }));
  const hash = createHash("sha256");
  for (const f of files) hash.update(`${f.path}\n${f.content}\n`);
  const kit = { version: hash.digest("hex").slice(0, 16), files };
  if (dir === templateDir()) cached = kit;
  return kit;
}

function bundledKit(): Kit | null {
  const kit = bundled as Kit;
  return kit.files?.length ? kit : null;
}

export function kitVersionJson(version: string): string {
  return `${JSON.stringify({ version, note: "Managed by GameSmith. The kit is updated automatically." }, null, 2)}\n`;
}

/** Returns how many files were written (0 when already current or unavailable). */
export async function syncKit(sandbox: SandboxClient, gameId: string, kit = localKit()): Promise<number> {
  if (!kit) return 0;
  let current: string | null = null;
  try {
    current = (JSON.parse(new TextDecoder().decode(await sandbox.readFile(gameId, KIT_VERSION_FILE))) as { version?: string }).version ?? null;
  } catch {
    current = null;
  }
  if (current === kit.version) return 0;
  const encoder = new TextEncoder();
  for (const file of kit.files) await sandbox.writeFile(gameId, file.path, encoder.encode(file.content));
  await sandbox.writeFile(gameId, KIT_VERSION_FILE, encoder.encode(kitVersionJson(kit.version)));
  return kit.files.length + 1;
}
