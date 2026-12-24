import "server-only";

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import type { SandboxClient } from "@/lib/server/sandbox/client";

import bundled from "./kit.generated.json";
import { templateDir } from "./playtest/typecheck";

export const KIT_VERSION_FILE = "src/kit/version.json";

type Kit = { version: string; files: { path: string; content: string }[] };

let cached: Kit | null | undefined;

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
