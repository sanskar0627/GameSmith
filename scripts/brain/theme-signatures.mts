import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const { decodePng } = await import("@/lib/server/agent/playtest/png");
const { averageSignature, referenceKey, SIGNATURE_BINS } = await import("@/lib/server/agent/theme/check");
const { ENVIRONMENTS } = await import("@/lib/server/agent/theme/spec");

const dir = process.argv[2];
const frames = (process.argv[3] ?? "a,b").split(",");
const out = process.argv[4] ?? join(process.cwd(), "lib/server/agent/theme/signatures.generated.json");
if (!dir) throw new Error("usage: theme-signatures.mts <shots dir> [frames=a,b] [out]");
const pattern = /^(runner|kart|platformer)-([a-z]+)-(day|dusk|night|dawn)-([a-z])\.png$/;
const groups = new Map<string, ReturnType<typeof decodePng>[]>();
for (const name of readdirSync(dir).sort()) {
  const m = pattern.exec(name);
  if (!m || !frames.includes(m[4]!) || !(ENVIRONMENTS as readonly string[]).includes(m[2]!)) continue;
  const key = referenceKey(m[1]!, m[2] as (typeof ENVIRONMENTS)[number], m[3]!);
  const list = groups.get(key) ?? [];
  list.push(decodePng(new Uint8Array(readFileSync(join(dir, name)))));
  groups.set(key, list);
}
const refs: Record<string, number[]> = {};
for (const [key, images] of [...groups.entries()].sort(([a], [b]) => a.localeCompare(b))) refs[key] = averageSignature(images);
writeFileSync(out, `${JSON.stringify({ bins: SIGNATURE_BINS, refs })}\n`);
console.log(`${Object.keys(refs).length} reference signatures from ${[...groups.values()].reduce((n, l) => n + l.length, 0)} frames`);
