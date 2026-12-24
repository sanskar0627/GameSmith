import type { EvalTarget } from "./suite";

export const RUBRIC_KEYS = ["readability", "distinctiveness", "polish", "feel", "completeness"] as const;
export type RubricKey = (typeof RUBRIC_KEYS)[number];
export type RubricScores = Record<RubricKey, number>;

export type PromptResult = {
  id: string;
  genre: string;
  target: EvalTarget;
  complexity: string;
  template: string | null;
  mode: "replay" | "real";
  success: boolean;
  error: string | null;
  steps: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  seconds: number;
  timeToFirstVersionSeconds: number | null;
  playtest: { verdict: "pass" | "warn" | "fail" | "none"; checks: Record<string, string>; problems: string[] };
  vision: RubricScores | null;
  bundleBytes: number | null;
  fps: number | null;
  drawCalls: number | null;
  screenshot: string | null;
};

export type RunSummary = {
  suiteVersion: number;
  startedAt: string;
  finishedAt: string;
  mode: "replay" | "real";
  model: string | null;
  totalCostUsd: number;
  results: PromptResult[];
};

export type GroupStats = {
  key: string;
  count: number;
  successRate: number;
  passRate: number;
  score: number;
  vision: number | null;
  costUsd: number;
  steps: number;
  seconds: number;
  fps: number | null;
};

export type Regression = { id: string; metric: string; before: number | string; after: number | string; severity: "high" | "medium" | "low" };

export const WEIGHTS = { success: 40, playtest: 20, vision: 20, performance: 15, budget: 5 } as const;

export const THRESHOLDS = {
  scoreDrop: 5,
  visionDrop: 0.5,
  costGrowth: 0.5,
  stepGrowth: 0.5,
  fpsDrop: 0.2,
  bundleGrowth: 0.15,
  drawCallBudget: 150,
  targetFps: 50,
} as const;

const mean = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0);
const round = (n: number, digits = 1) => Math.round(n * 10 ** digits) / 10 ** digits;

export function visionAverage(v: RubricScores | null): number | null {
  if (!v) return null;
  return mean(RUBRIC_KEYS.map((k) => v[k]));
}

export function promptScore(r: PromptResult): number {
  if (!r.success) return 0;
  let score = WEIGHTS.success;
  score += r.playtest.verdict === "pass" ? WEIGHTS.playtest : r.playtest.verdict === "warn" ? WEIGHTS.playtest / 2 : 0;
  const vision = visionAverage(r.vision);
  const visionPart = vision === null ? (r.playtest.verdict === "pass" ? 0.6 : 0.3) : (vision - 1) / 4;
  score += WEIGHTS.vision * visionPart;
  const fpsPart = r.fps === null ? 0.5 : Math.min(1, r.fps / THRESHOLDS.targetFps);
  const callPart = r.drawCalls === null ? 0.5 : r.drawCalls <= THRESHOLDS.drawCallBudget ? 1 : Math.max(0, 1 - (r.drawCalls - THRESHOLDS.drawCallBudget) / THRESHOLDS.drawCallBudget);
  score += WEIGHTS.performance * (fpsPart * 0.6 + callPart * 0.4);
  const budgetPart = r.mode === "replay" ? 1 : r.costUsd <= 0.25 ? 1 : Math.max(0, 1 - (r.costUsd - 0.25) / 0.75);
  score += WEIGHTS.budget * budgetPart;
  return round(score);
}

export function groupBy(results: PromptResult[], key: (r: PromptResult) => string): GroupStats[] {
  const groups = new Map<string, PromptResult[]>();
  for (const r of results) {
    const k = key(r);
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  return [...groups.entries()]
    .map(([k, list]) => {
      const visions = list.map((r) => visionAverage(r.vision)).filter((v): v is number => v !== null);
      const fps = list.map((r) => r.fps).filter((v): v is number => v !== null);
      return {
        key: k,
        count: list.length,
        successRate: round(list.filter((r) => r.success).length / list.length, 3),
        passRate: round(list.filter((r) => r.playtest.verdict === "pass").length / list.length, 3),
        score: round(mean(list.map(promptScore))),
        vision: visions.length ? round(mean(visions), 2) : null,
        costUsd: round(mean(list.map((r) => r.costUsd)), 4),
        steps: round(mean(list.map((r) => r.steps))),
        seconds: round(mean(list.map((r) => r.seconds))),
        fps: fps.length ? round(mean(fps)) : null,
      };
    })
    .sort((a, b) => a.key.localeCompare(b.key));
}

export function overall(results: PromptResult[]): GroupStats {
  return groupBy(results, () => "all")[0] ?? { key: "all", count: 0, successRate: 0, passRate: 0, score: 0, vision: null, costUsd: 0, steps: 0, seconds: 0, fps: null };
}

const growth = (before: number, after: number) => (before > 0 ? (after - before) / before : after > 0 ? Infinity : 0);

export function findRegressions(baseline: PromptResult[], current: PromptResult[]): Regression[] {
  const before = new Map(baseline.map((r) => [r.id, r]));
  const out: Regression[] = [];
  for (const r of current) {
    const b = before.get(r.id);
    if (!b) continue;
    if (b.success && !r.success) out.push({ id: r.id, metric: "success", before: "saved", after: r.error ?? "no version", severity: "high" });
    if (!r.success) continue;
    const rank = { pass: 3, warn: 2, fail: 1, none: 0 } as const;
    if (rank[r.playtest.verdict] < rank[b.playtest.verdict]) {
      out.push({ id: r.id, metric: "playtest", before: b.playtest.verdict, after: r.playtest.verdict, severity: r.playtest.verdict === "fail" ? "high" : "medium" });
    }
    const scoreBefore = promptScore(b);
    const scoreAfter = promptScore(r);
    if (scoreBefore - scoreAfter >= THRESHOLDS.scoreDrop) out.push({ id: r.id, metric: "score", before: scoreBefore, after: scoreAfter, severity: scoreBefore - scoreAfter >= THRESHOLDS.scoreDrop * 3 ? "high" : "medium" });
    const vb = visionAverage(b.vision);
    const va = visionAverage(r.vision);
    if (vb !== null && va !== null && vb - va >= THRESHOLDS.visionDrop) out.push({ id: r.id, metric: "vision", before: round(vb, 2), after: round(va, 2), severity: "medium" });
    if (r.mode === "real" && b.mode === "real" && growth(b.costUsd, r.costUsd) > THRESHOLDS.costGrowth) out.push({ id: r.id, metric: "cost", before: b.costUsd, after: r.costUsd, severity: "low" });
    if (growth(b.steps, r.steps) > THRESHOLDS.stepGrowth) out.push({ id: r.id, metric: "steps", before: b.steps, after: r.steps, severity: "low" });
    if (b.fps !== null && r.fps !== null && growth(b.fps, r.fps) < -THRESHOLDS.fpsDrop) out.push({ id: r.id, metric: "fps", before: b.fps, after: r.fps, severity: "medium" });
    if (b.bundleBytes !== null && r.bundleBytes !== null && growth(b.bundleBytes, r.bundleBytes) > THRESHOLDS.bundleGrowth) out.push({ id: r.id, metric: "bundle", before: b.bundleBytes, after: r.bundleBytes, severity: "low" });
    if (r.drawCalls !== null && r.drawCalls > THRESHOLDS.drawCallBudget && (b.drawCalls ?? 0) <= THRESHOLDS.drawCallBudget) out.push({ id: r.id, metric: "drawCalls", before: b.drawCalls ?? 0, after: r.drawCalls, severity: "medium" });
  }
  const sev = { high: 0, medium: 1, low: 2 } as const;
  return out.sort((a, b) => sev[a.severity] - sev[b.severity] || a.id.localeCompare(b.id) || a.metric.localeCompare(b.metric));
}

export function missingFromRun(baseline: PromptResult[], current: PromptResult[]): string[] {
  const ids = new Set(current.map((r) => r.id));
  return baseline.filter((r) => !ids.has(r.id)).map((r) => r.id);
}
