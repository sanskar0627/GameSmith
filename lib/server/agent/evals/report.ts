import { findRegressions, groupBy, missingFromRun, overall, promptScore, RUBRIC_KEYS, visionAverage, type GroupStats, type PromptResult, type Regression, type RunSummary } from "./scoring";

const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const pct = (n: number) => `${Math.round(n * 100)}%`;
const usd = (n: number) => `$${n.toFixed(n < 0.01 && n > 0 ? 4 : 3)}`;
const kb = (n: number | null) => (n === null ? "–" : n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`);
const num = (n: number | null, digits = 0) => (n === null ? "–" : n.toFixed(digits));

const CSS = `
:root{--bg:#f6f1e7;--ink:#221a12;--muted:#7a6a58;--card:#fffdf8;--line:#e6dccb;--ember:#e0582a;--good:#2f8f4e;--warn:#c48a12;--bad:#c23b2a}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:1200px;margin:0 auto;padding:32px 20px 64px}
h1{font-size:28px;margin:0 0 4px;letter-spacing:-.01em}h2{font-size:18px;margin:36px 0 12px}
.meta{color:var(--muted)}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-top:20px}
.tile{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px 16px}
.tile b{display:block;font-size:26px;font-variant-numeric:tabular-nums}.tile span{color:var(--muted);font-size:12px;text-transform:uppercase;letter-spacing:.06em}
table{width:100%;border-collapse:collapse;background:var(--card);border:1px solid var(--line);border-radius:14px;overflow:hidden}
th,td{padding:8px 10px;text-align:left;border-bottom:1px solid var(--line);font-variant-numeric:tabular-nums;white-space:nowrap}
th{font-size:12px;color:var(--muted);text-transform:uppercase;letter-spacing:.05em;background:#fbf6ec}
tr:last-child td{border-bottom:0}
.pill{display:inline-block;padding:1px 9px;border-radius:999px;font-size:12px;font-weight:600}
.pass{background:#e2f3e7;color:var(--good)}.warn{background:#fbefd3;color:var(--warn)}.fail,.high{background:#f8e0dc;color:var(--bad)}.none{background:#eee;color:#777}.medium{background:#fbefd3;color:var(--warn)}.low{background:#eef0f4;color:#556}
.bar{display:inline-block;height:8px;border-radius:4px;background:var(--ember);vertical-align:middle;margin-right:6px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:14px}
figure{margin:0;background:var(--card);border:1px solid var(--line);border-radius:14px;overflow:hidden}
figure img{display:block;width:100%;height:150px;object-fit:cover;background:#ddd}
figure figcaption{padding:8px 10px;font-size:12px}figure figcaption b{display:block;font-size:13px}
.empty{color:var(--muted);padding:12px 0}
.delta-up{color:var(--good)}.delta-down{color:var(--bad)}
`;

function groupTable(title: string, groups: GroupStats[], base: GroupStats[] | null): string {
  if (!groups.length) return "";
  const prev = new Map((base ?? []).map((g) => [g.key, g]));
  const rows = groups
    .map((g) => {
      const b = prev.get(g.key);
      const delta = b ? g.score - b.score : null;
      const deltaHtml = delta === null || Math.abs(delta) < 0.05 ? "" : ` <span class="${delta > 0 ? "delta-up" : "delta-down"}">${delta > 0 ? "+" : ""}${delta.toFixed(1)}</span>`;
      return `<tr><td>${esc(g.key)}</td><td>${g.count}</td><td>${pct(g.successRate)}</td><td>${pct(g.passRate)}</td><td><span class="bar" style="width:${Math.round(g.score)}px"></span>${g.score.toFixed(1)}${deltaHtml}</td><td>${num(g.vision, 2)}</td><td>${g.steps.toFixed(1)}</td><td>${usd(g.costUsd)}</td><td>${g.seconds.toFixed(0)} s</td><td>${num(g.fps)}</td></tr>`;
    })
    .join("");
  return `<h2>${esc(title)}</h2><table><thead><tr><th>${esc(title.replace(/^By /, ""))}</th><th>Prompts</th><th>Saved</th><th>Playtest pass</th><th>Score</th><th>Vision</th><th>Steps</th><th>Cost</th><th>Time</th><th>FPS</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function regressionList(regressions: Regression[], missing: string[]): string {
  if (!regressions.length && !missing.length) return `<h2>Regressions vs baseline</h2><p class="empty">None.</p>`;
  const rows = regressions.map((r) => `<tr><td><span class="pill ${r.severity}">${r.severity}</span></td><td>${esc(r.id)}</td><td>${esc(r.metric)}</td><td>${esc(r.before)}</td><td>${esc(r.after)}</td></tr>`).join("");
  const gone = missing.length ? `<p class="meta">Not run this time: ${missing.map(esc).join(", ")}</p>` : "";
  return `<h2>Regressions vs baseline</h2>${regressions.length ? `<table><thead><tr><th>Severity</th><th>Prompt</th><th>Metric</th><th>Before</th><th>After</th></tr></thead><tbody>${rows}</tbody></table>` : ""}${gone}`;
}

function resultRows(results: PromptResult[]): string {
  return results
    .map((r) => {
      const v = visionAverage(r.vision);
      const rubric = r.vision ? RUBRIC_KEYS.map((k) => `${k[0]!.toUpperCase()}${r.vision![k]}`).join(" ") : "";
      return `<tr><td>${esc(r.id)}</td><td>${esc(r.genre)}</td><td>${esc(r.target)}</td><td>${esc(r.template ?? "–")}</td><td>${r.success ? '<span class="pill pass">saved</span>' : `<span class="pill fail" title="${esc(r.error ?? "")}">failed</span>`}</td><td><span class="pill ${r.playtest.verdict}">${r.playtest.verdict}</span></td><td>${promptScore(r).toFixed(1)}</td><td title="${esc(rubric)}">${num(v, 2)}</td><td>${r.steps}</td><td>${(r.inputTokens / 1000).toFixed(1)}k / ${(r.outputTokens / 1000).toFixed(1)}k</td><td>${usd(r.costUsd)}</td><td>${r.timeToFirstVersionSeconds === null ? "–" : `${r.timeToFirstVersionSeconds.toFixed(0)} s`}</td><td>${num(r.fps)}</td><td>${num(r.drawCalls)}</td><td>${kb(r.bundleBytes)}</td></tr>`;
    })
    .join("");
}

function shots(results: PromptResult[]): string {
  const withShots = results.filter((r) => r.screenshot);
  if (!withShots.length) return `<p class="empty">No screenshots.</p>`;
  return `<div class="grid">${withShots
    .map((r) => `<figure><a href="${esc(r.screenshot)}"><img loading="lazy" alt="${esc(r.id)}" src="${esc(r.screenshot)}"></a><figcaption><b>${esc(r.id)}</b>${esc(r.genre)} · ${esc(r.target)} · score ${promptScore(r).toFixed(1)}</figcaption></figure>`)
    .join("")}</div>`;
}

export function renderReport(run: RunSummary, baseline: RunSummary | null): string {
  const all = overall(run.results);
  const base = baseline ? overall(baseline.results) : null;
  const regressions = baseline ? findRegressions(baseline.results, run.results) : [];
  const missing = baseline ? missingFromRun(baseline.results, run.results) : [];
  const tile = (label: string, value: string) => `<div class="tile"><b>${value}</b><span>${esc(label)}</span></div>`;
  const scoreDelta = base ? ` (${all.score - base.score >= 0 ? "+" : ""}${(all.score - base.score).toFixed(1)})` : "";
  const by = (f: (r: PromptResult) => string, list: PromptResult[] | undefined) => (list ? groupBy(list, f) : null);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>GameSmith quality evals</title><style>${CSS}</style></head><body><main>
<h1>GameSmith quality evals</h1>
<div class="meta">Suite v${run.suiteVersion} · ${esc(run.mode === "replay" ? "deterministic replay" : `real model ${run.model ?? ""}`)} · ${esc(run.startedAt)} to ${esc(run.finishedAt)}${baseline ? ` · baseline ${esc(baseline.startedAt)}` : " · no baseline"}</div>
<div class="tiles">${tile("Prompts", String(all.count))}${tile("Saved a version", pct(all.successRate))}${tile("Playtest pass", pct(all.passRate))}${tile("Score", `${all.score.toFixed(1)}${scoreDelta}`)}${tile("Vision rubric", num(all.vision, 2))}${tile("Spend", usd(run.totalCostUsd))}${tile("Regressions", String(regressions.length))}</div>
${regressionList(regressions, missing)}
${groupTable("By genre", groupBy(run.results, (r) => r.genre), by((r) => r.genre, baseline?.results))}
${groupTable("By target", groupBy(run.results, (r) => r.target), by((r) => r.target, baseline?.results))}
${groupTable("By template", groupBy(run.results, (r) => r.template ?? "none"), by((r) => r.template ?? "none", baseline?.results))}
<h2>Every prompt</h2><table><thead><tr><th>Prompt</th><th>Genre</th><th>Target</th><th>Template</th><th>Result</th><th>Playtest</th><th>Score</th><th>Vision</th><th>Steps</th><th>Tokens in/out</th><th>Cost</th><th>First version</th><th>FPS</th><th>Draws</th><th>Bundle</th></tr></thead><tbody>${resultRows(run.results)}</tbody></table>
<h2>Screenshots</h2>${shots(run.results)}
</main></body></html>`;
}
