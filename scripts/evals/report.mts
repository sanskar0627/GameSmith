import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const [runPath, baselinePath, outPath] = process.argv.slice(2);
if (!runPath) throw new Error("Usage: npx tsx scripts/evals/report.mts <run.json> [baseline.json] [report.html]");
const { renderReport } = await import("@/lib/server/agent/evals/report");
const { findRegressions } = await import("@/lib/server/agent/evals/scoring");
type RunSummary = import("@/lib/server/agent/evals/scoring").RunSummary;
const read = (p: string) => JSON.parse(readFileSync(resolve(p), "utf8")) as RunSummary;
const run = read(runPath);
const baseline = baselinePath ? read(baselinePath) : null;
const out = resolve(outPath ?? runPath.replace(/\.json$/, ".html"));
writeFileSync(out, renderReport(run, baseline));
const regressions = baseline ? findRegressions(baseline.results, run.results) : [];
for (const r of regressions) console.log(`${r.severity.padEnd(6)} ${r.id} ${r.metric}: ${r.before} -> ${r.after}`);
console.log(`${out} (${regressions.length} regressions)`);
process.exit(regressions.some((r) => r.severity === "high") ? 2 : 0);
