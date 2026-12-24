import nextEnv from "@next/env";
nextEnv.loadEnvConfig(process.cwd());
const { SandboxClient } = await import("@/lib/server/sandbox/client");
const { verifyGame, playtestConfig } = await import("@/lib/server/agent/playtest");
const { readFileSync, readdirSync, statSync } = await import("node:fs");
const { join, relative } = await import("node:path");
const sb = new SandboxClient(process.env.SANDBOX_MANAGER_URL!, process.env.SANDBOX_MANAGER_TOKEN!);
const gameId = process.argv[2] ?? "0b0b0b0b-1111-4222-8333-444455556666";
const src = process.argv[3]; // folder with files to upload (relative paths)
const t0 = Date.now();
const st = await sb.status(gameId);
if (!st.running) await sb.start(gameId);
console.log("sandbox up", Date.now() - t0, "ms");
function walk(d: string): string[] { return readdirSync(d).flatMap((f) => statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]); }
if (src) for (const f of walk(src)) { await sb.writeFile(gameId, relative(src, f), readFileSync(f)); }
const kit = "sandbox/template/files/src";
for (const f of walk(kit)) if (process.env.UPLOAD_KIT !== "0" && (f.includes("/kit/") || (!src && f.endsWith("main.ts")))) await sb.writeFile(gameId, relative("sandbox/template/files", f), readFileSync(f));
await new Promise((r) => setTimeout(r, 1500));
const cfg = { ...playtestConfig(), shotsDir: process.env.SHOTS ?? "/home/claude/shots/brain/raw" };
const plan = process.env.CONTROLS ? { controls: JSON.parse(process.env.CONTROLS) } : null;
const res = await verifyGame({ sandbox: sb, gameId, plan: plan as never, config: cfg, label: process.env.LABEL ?? "starter" });
console.log(JSON.stringify({ verdict: res.report.verdict, checks: res.report.checks, problems: res.report.problems, typecheck: res.typecheck, ms: res.durationMs, skipped: res.browserSkipped }, null, 1));
