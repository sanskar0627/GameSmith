import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

import nextEnv from "@next/env";

nextEnv.loadEnvConfig(process.cwd());

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const has = (name: string) => args.includes(name);
const list = (name: string) => flag(name)?.split(",").map((s) => s.trim()).filter(Boolean);

const suitePath = resolve(flag("--suite") ?? "scripts/evals/prompts.json");
const outDir = resolve(flag("--out") ?? process.env.EVALS_OUT ?? "evals-results");
const real = has("--real");
const record = has("--record");
const modelId = flag("--model") ?? null;
const visionModelId = flag("--vision-model") ?? null;
const maxUsd = Number(flag("--max-usd") ?? (real || visionModelId ? "0.5" : "0"));
const baselinePath = resolve(flag("--baseline") ?? join(outDir, "baseline.json"));
const skipTargets = has("--no-targets");
const skipBundle = has("--no-bundle");
const updateBaseline = has("--update-baseline");
const maxTurns = Number(flag("--turns") ?? 5);

if (!/_test(_[a-z0-9]+)?$/.test(new URL(process.env.DATABASE_URL ?? "postgres://x/none").pathname)) {
  throw new Error("Point DATABASE_URL at a *_test database for the eval runner.");
}
if (real && !modelId) throw new Error("--real needs --model <catalog id> (a cheap one).");
if ((real || visionModelId) && !(maxUsd > 0)) throw new Error("Real model calls need a positive --max-usd cap.");
if ((real || visionModelId) && maxUsd > 2) throw new Error("--max-usd is capped at 2 for eval runs.");

const { eq, asc } = await import("drizzle-orm");
const { db } = await import("@/lib/db");
const { games, gameVersions, messages, users, agentRuns } = await import("@/lib/db/schema");
const { MemoryBus } = await import("@/lib/server/agent/bus");
const { setAgentRuntimeForTests } = await import("@/lib/server/agent/queue");
const { executeRun } = await import("@/lib/server/agent/runner");
const { createRun, cancelRun } = await import("@/lib/server/agent/service");
const { saveProviderKey } = await import("@/lib/server/keys");
const { runSandbox, readTarGz } = await import("@/lib/server/sandbox/service");
const { getModel } = await import("@/lib/ai/models");
const { chatModel } = await import("@/lib/ai/providers");
const { costMicroUsd } = await import("@/lib/billing/pricing");
const { effectiveInputTokens } = await import("@/lib/server/agent/usage");
const { playtestConfig } = await import("@/lib/server/agent/playtest");
const { playInBrowser } = await import("@/lib/server/agent/playtest/browser");
const { inputsFromControls } = await import("@/lib/server/agent/playtest/analysis");
const { reviewScreenshots } = await import("@/lib/server/agent/review");
const { getTemplate } = await import("@/lib/server/agent/templates");
const { loadSuite, selectPrompts, VIEWPORTS } = await import("@/lib/server/agent/evals/suite");
const { cassetteFrom, recordingModel, replayTurns, scriptedModel } = await import("@/lib/server/agent/evals/replay");
const { renderReport } = await import("@/lib/server/agent/evals/report");
const { promptScore } = await import("@/lib/server/agent/evals/scoring");
type PromptResult = import("@/lib/server/agent/evals/scoring").PromptResult;
type RunSummary = import("@/lib/server/agent/evals/scoring").RunSummary;
type EvalPrompt = import("@/lib/server/agent/evals/suite").EvalPrompt;
type Script = import("@/lib/server/agent/evals/replay").Script;
type Cassette = import("@/lib/server/agent/evals/replay").Cassette;
type RunUsage = import("@/lib/server/agent/usage").RunUsage;
type MessagePart = import("@/lib/workspace/types").MessagePart;
type LanguageModel = import("ai").LanguageModel;

const suite = loadSuite(suitePath);
const prompts = selectPrompts(suite, { deterministic: !real, ids: list("--ids"), genres: list("--genres"), templates: list("--templates"), limit: flag("--limit") ? Number(flag("--limit")) : undefined });
if (!prompts.length) throw new Error("No prompts selected.");
const shotsDir = join(outDir, "shots");
const cassettesDir = resolve("scripts/evals/cassettes");
mkdirSync(shotsDir, { recursive: true });

const key = process.env.PLATFORM_OPENROUTER_API_KEY;
const modelSpec = modelId ? getModel(modelId) : undefined;
const visionSpec = visionModelId ? getModel(visionModelId) : undefined;
if (modelId && !modelSpec) throw new Error(`Unknown model ${modelId}`);
if (visionModelId && !visionSpec) throw new Error(`Unknown vision model ${visionModelId}`);
for (const spec of [modelSpec, visionSpec]) {
  if (!spec) continue;
  if (/sonnet|opus/i.test(spec.id)) throw new Error(`${spec.id} is too expensive for evals: pick a cheap model.`);
  if (!key) throw new Error("PLATFORM_OPENROUTER_API_KEY is not set");
}

async function openRouterUsage(): Promise<number | null> {
  if (!key) return null;
  try {
    const res = await fetch("https://openrouter.ai/api/v1/key", { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15_000) });
    const body = (await res.json()) as { data?: { usage?: number } };
    return typeof body.data?.usage === "number" ? body.data.usage : null;
  } catch {
    return null;
  }
}

const usageBefore = real || visionModelId ? await openRouterUsage() : null;
if (usageBefore !== null) console.log(`[evals] OpenRouter usage before: $${usageBefore.toFixed(4)}`);

let spentUsd = 0;
const stopForBudget = () => (real || visionModelId) && spentUsd >= maxUsd;

const bus = new MemoryBus();
const usages = new Map<string, RunUsage>();
let currentModel: LanguageModel | null = null;
let activeRun: { userId: string; gameId: string; runId: string } | null = null;

function budgetGuard(model: LanguageModel, spec: NonNullable<typeof modelSpec>, sink: Script): LanguageModel {
  return recordingModel(model, (step) => {
    sink.push(step);
    const end = step.find((c) => c.type === "finish");
    if (end?.type === "finish") spentUsd += costMicroUsd(spec, { inputTokens: end.usage.inputTokens.total ?? 0, outputTokens: end.usage.outputTokens.total ?? 0 }) / 1e6;
    if (spentUsd >= maxUsd && activeRun) {
      console.log(`[evals] budget reached ($${spentUsd.toFixed(3)} of $${maxUsd}), canceling the run`);
      void cancelRun(activeRun.userId, activeRun.gameId, activeRun.runId).catch(() => null);
    }
  });
}

setAgentRuntimeForTests({
  bus,
  inline: (runId) =>
    executeRun(runId, {
      bus,
      sandbox: runSandbox,
      modelFor: (spec, apiKey) => currentModel ?? chatModel(spec, apiKey),
      helperModelFor: real ? undefined : null,
      onUsage: (id, usage) => void usages.set(id, usage),
    }),
});

function runCost(usage: RunUsage | undefined): number {
  let cost = 0;
  for (const [id, mu] of Object.entries(usage?.byModel ?? {})) {
    const spec = getModel(id);
    if (spec) cost += costMicroUsd(spec, { inputTokens: Math.round(effectiveInputTokens(spec, mu)), outputTokens: mu.outputTokens }) / 1e6;
  }
  return cost;
}

async function lastParts(gameId: string): Promise<MessagePart[]> {
  const rows = await db().select().from(messages).where(eq(messages.gameId, gameId)).orderBy(asc(messages.createdAt));
  return rows.filter((r) => r.role === "assistant").at(-1)?.parts ?? [];
}

async function waitForRun(runId: string, timeoutMs = 15 * 60_000) {
  const started = Date.now();
  for (;;) {
    await new Promise((r) => setTimeout(r, 1000));
    const [row] = await db().select().from(agentRuns).where(eq(agentRuns.id, runId));
    if (row && row.status !== "running") return row;
    if (Date.now() - started > timeoutMs) throw new Error(`Run ${runId} did not finish in time`);
  }
}

function cassette(name: string): Cassette {
  return JSON.parse(readFileSync(join(cassettesDir, `${name}.json`), "utf8")) as Cassette;
}

function themeOf(templateId: string): string | null {
  return getTemplate(templateId)?.files.find((f) => f.path === "src/game/theme.ts")?.content ?? null;
}

async function evaluate(prompt: EvalPrompt): Promise<PromptResult> {
  const started = Date.now();
  const userId = `user_eval_${prompt.id}`;
  await db().delete(users).where(eq(users.id, userId));
  await db().insert(users).values({ id: userId, email: `${prompt.id}@evals.test`, name: prompt.id });
  if (real) await saveProviderKey(userId, "openrouter", key!, { verify: async () => ({ ok: true }) });
  const [game] = await db().insert(games).values({ ownerId: userId, title: prompt.id, pitch: prompt.prompt.slice(0, 280), modelId: modelId ?? "openrouter/x-ai/grok-4.7" }).returning();
  await db().insert(messages).values({ gameId: game!.id, role: "user", parts: [{ type: "text", text: prompt.prompt }] });

  const turns = real ? null : replayTurns(prompt, { theme: themeOf, fixtures: resolve("tests/fixtures/games"), cassette });
  const recorded: Script[] = [];
  let steps = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  let costUsd = 0;
  let error: string | null = null;
  let parts: MessagePart[] = [];
  const result: PromptResult = {
    id: prompt.id,
    genre: prompt.genre,
    target: prompt.target,
    complexity: prompt.complexity,
    template: prompt.template,
    mode: real ? "real" : "replay",
    success: false,
    error: null,
    steps: 0,
    inputTokens: 0,
    outputTokens: 0,
    costUsd: 0,
    seconds: 0,
    timeToFirstVersionSeconds: null,
    playtest: { verdict: "none", checks: {}, problems: [] },
    vision: null,
    bundleBytes: null,
    fps: null,
    drawCalls: null,
    screenshot: null,
  };

  const turn = async (index: number, input: Parameters<typeof createRun>[2]) => {
    if (turns) currentModel = scriptedModel(turns[Math.min(index, turns.length - 1)]!).model;
    else {
      const sink: Script = [];
      recorded.push(sink);
      currentModel = budgetGuard(chatModel(modelSpec!, key!), modelSpec!, sink);
    }
    const { runId } = await createRun(userId, game!.id, input);
    activeRun = { userId, gameId: game!.id, runId };
    const row = await waitForRun(runId);
    activeRun = null;
    await new Promise((r) => setTimeout(r, 300));
    const usage = usages.get(runId);
    steps += row.steps ?? 0;
    inputTokens += usage?.total.inputTokens ?? 0;
    outputTokens += usage?.total.outputTokens ?? 0;
    if (real) costUsd += runCost(usage);
    if (row.error) error = row.error;
    parts = await lastParts(game!.id);
    console.log(`[evals] ${prompt.id} turn ${index + 1}: ${row.status} (${row.steps ?? 0} steps)${row.error ? ` ${row.error}` : ""}`);
  };

  try {
    await turn(0, { kind: "resume" });
    for (let i = 1; i < (turns ? turns.length : maxTurns); i++) {
      if (stopForBudget()) break;
      const [g] = await db().select().from(games).where(eq(games.id, game!.id));
      if ((g?.currentVersion ?? 0) > 0) break;
      const ask = parts.find((p): p is Extract<MessagePart, { type: "ask" }> => p.type === "ask" && !p.answer);
      const brief = parts.find((p) => p.type === "brief" && p.status === "proposed");
      if (ask) await turn(i, { kind: "answer", askId: ask.id, value: ask.options[0]!.label });
      else if (brief) await turn(i, { kind: "approve" });
      else await turn(i, { kind: "prompt", text: "Keep going: build it and save a playable version." });
    }
  } catch (e) {
    error = (e as Error).message;
  }

  const versions = await db().select().from(gameVersions).where(eq(gameVersions.gameId, game!.id)).orderBy(asc(gameVersions.createdAt));
  result.success = versions.length > 0;
  result.timeToFirstVersionSeconds = versions[0] ? Math.max(0, (versions[0].createdAt.getTime() - started) / 1000) : null;
  const playtests = parts.filter((p): p is Extract<MessagePart, { type: "playtest" }> => p.type === "playtest");
  const last = playtests.at(-1);
  if (last) {
    result.playtest = {
      verdict: last.state === "passed" ? "pass" : last.state === "warned" ? "warn" : last.state === "failed" ? "fail" : "none",
      checks: Object.fromEntries(last.checks.map((c) => [c.id, c.state])),
      problems: last.checks.filter((c) => c.state === "fail" || c.state === "warn").map((c) => `${c.label}${c.detail ? `: ${c.detail}` : ""}`.slice(0, 200)),
    };
  }

  const sandbox = runSandbox();
  const status = await sandbox.status(game!.id).catch(() => ({ running: false as const }));
  const config = playtestConfig();
  if (result.success && !skipTargets && status.running && config.chromePath && config.previewOrigin) {
    const url = `${config.previewOrigin.replace(/\/$/, "")}${status.previewPath}`;
    const plan = prompt.brief ? { controls: prompt.brief.controls } : null;
    const browser = await playInBrowser({ url, chromePath: config.chromePath, inputs: inputsFromControls(plan?.controls), viewport: VIEWPORTS[prompt.target], timeoutMs: 120_000 }).catch((e) => {
      console.log(`[evals] ${prompt.id} target playtest failed: ${(e as Error).message}`);
      return null;
    });
    if (browser) {
      const o = browser.observation;
      result.fps = o.frameMs && o.frameMs.median > 0 ? Math.round(1000 / o.frameMs.median) : null;
      const calls = Number((o.after?.data as Record<string, unknown> | undefined)?.drawCalls);
      result.drawCalls = Number.isFinite(calls) && calls > 0 ? calls : null;
      const shot = browser.screenshots.input ?? browser.screenshots.started;
      if (shot) {
        const file = join(shotsDir, `${prompt.id}.png`);
        writeFileSync(file, shot);
        result.screenshot = relative(outDir, file);
      }
      if (visionSpec && !stopForBudget()) {
        const shotsForReview = [browser.screenshots.started, browser.screenshots.input].filter((b): b is Buffer => !!b);
        const plan = { genre: prompt.genre, artDirection: prompt.brief?.style ?? prompt.prompt } as never;
        const { review, usage: reviewUsage } = await reviewScreenshots({
          model: chatModel(visionSpec, key!),
          plan,
          screenshots: shotsForReview,
          structured: visionSpec.provider !== "openrouter",
          vision: visionSpec.vision,
        });
        if (review) result.vision = review.scores;
        if (reviewUsage) {
          const u = reviewUsage as { inputTokens?: number; outputTokens?: number };
          const visionCost = costMicroUsd(visionSpec, { inputTokens: u.inputTokens ?? 0, outputTokens: u.outputTokens ?? 0 }) / 1e6;
          spentUsd += visionCost;
          costUsd += visionCost;
        }
      }
    }
  }
  if (result.success && !skipBundle && status.running) {
    try {
      const entries = await readTarGz(await sandbox.build(game!.id));
      result.bundleBytes = entries.filter((e) => !e.dir).reduce((n, e) => n + e.data.length, 0);
    } catch (e) {
      console.log(`[evals] ${prompt.id} build failed: ${(e as Error).message.slice(0, 200)}`);
    }
  }
  await sandbox.stop(game!.id, true).catch(() => null);

  if (real && record && result.success) {
    mkdirSync(cassettesDir, { recursive: true });
    writeFileSync(join(cassettesDir, `${prompt.id}.json`), `${JSON.stringify(cassetteFrom(recorded, modelId!), null, 1)}\n`);
  }
  if (!real) costUsd = 0;
  Object.assign(result, { steps, inputTokens, outputTokens, costUsd: Number(costUsd.toFixed(5)), error: result.success ? null : (error ?? "No version saved"), seconds: Math.round((Date.now() - started) / 1000) });
  return result;
}

const startedAt = new Date().toISOString();
const results: PromptResult[] = [];
for (const prompt of prompts) {
  if (stopForBudget()) {
    console.log(`[evals] budget of $${maxUsd} reached: skipping ${prompt.id} and the rest`);
    break;
  }
  const r = await evaluate(prompt);
  results.push(r);
  console.log(`[evals] ${r.id}: ${r.success ? "saved" : "failed"} playtest=${r.playtest.verdict} score=${promptScore(r)} fps=${r.fps ?? "-"} draws=${r.drawCalls ?? "-"} bundle=${r.bundleBytes ?? "-"} ${r.seconds}s $${r.costUsd}`);
}

const summary: RunSummary = { suiteVersion: suite.version, startedAt, finishedAt: new Date().toISOString(), mode: real ? "real" : "replay", model: modelId, totalCostUsd: Number(results.reduce((n, r) => n + r.costUsd, 0).toFixed(5)), results };
const baseline = existsSync(baselinePath) ? (JSON.parse(readFileSync(baselinePath, "utf8")) as RunSummary) : null;
const stamp = startedAt.replace(/[:.]/g, "-");
writeFileSync(join(outDir, `run-${stamp}.json`), `${JSON.stringify(summary, null, 2)}\n`);
writeFileSync(join(outDir, "latest.json"), `${JSON.stringify(summary, null, 2)}\n`);
writeFileSync(join(outDir, "report.html"), renderReport(summary, baseline));
if (updateBaseline || !baseline) writeFileSync(baselinePath, `${JSON.stringify(summary, null, 2)}\n`);
const usageAfter = real || visionModelId ? await openRouterUsage() : null;
if (usageBefore !== null && usageAfter !== null) console.log(`[evals] OpenRouter usage after: $${usageAfter.toFixed(4)} (delta $${(usageAfter - usageBefore).toFixed(4)}, includes any concurrent use of the key)`);
console.log(`[evals] ${results.filter((r) => r.success).length}/${results.length} saved, report ${join(outDir, "report.html")}`);

setAgentRuntimeForTests(null);
await db().$client.end();
process.exit(results.length && results.every((r) => r.success) ? 0 : 1);
