import "server-only";

import { randomUUID } from "node:crypto";

import { generateText, hasToolCall, isStepCount, streamText, type LanguageModel, type ModelMessage, type StopCondition } from "ai";
import { and, eq, exists, isNull, max } from "drizzle-orm";

import { describeProviderError, type ProviderErrorInfo } from "@/lib/ai/errors";
import { getModel, modelOrDefault, stepClass, type ModelSpec } from "@/lib/ai/models";
import { chatModel } from "@/lib/ai/providers";
import { accumulateUsage } from "@/lib/ai/usage";
import { costMicroUsd, runBudgetSparks, sparksForCost, type TokenUsage } from "@/lib/billing/pricing";
import { db, type Database } from "@/lib/db";
import { agentRuns, gameVersions, games, messages, type AgentRun } from "@/lib/db/schema";
import { reportError } from "@/lib/observability/report";
import { resolveRunCredentials } from "@/lib/server/ai/access";
import { extendRun, finishRun, runAllowance, SETTLE_FAILED_MESSAGE, settleRun } from "@/lib/server/billing/runs";
import { recordRunUsage } from "@/lib/server/billing/usage";
import { listMessages, toChatMessage } from "@/lib/server/games/queries";
import { SandboxError, type SandboxClient } from "@/lib/server/sandbox/client";
import { assetAvailability } from "@/lib/server/assets/service";
import { runSandbox } from "@/lib/server/sandbox/service";
import { playerInsights } from "@/lib/server/play/analytics";
import type { RunEvent } from "@/lib/workspace/events";
import { planSchema, type GamePlan } from "@/lib/workspace/plan";
import type { AgentActivity, BuildState, BuildStep, ChatMessage, FileTool, MessagePart, PlaytestPart } from "@/lib/workspace/types";

import type { RunBus } from "./bus";
import { compactSteps, extractiveSummary, mergeSummary, selectHistory, withCacheBreakpoint } from "./compaction";
import { buildContext } from "./context";
import { ASK_TOOL, BRIEF_TOOL, stripLeakedToolMarkup, toModelMessages } from "./history";
import { addNotes, loadMemory, noteDelete, noteWrite, refreshFileMap, removeNotes, saveMemory, type ProjectMemory } from "./memory";
import { expandBrief, normalizeBrief } from "./planner";
import { verifyGame, playtestConfig, type PlaytestConfig, type VerifyResult } from "./playtest";
import { localKit, syncKit } from "./kit-sync";
import { ASSETS_DOCS } from "./assets-tool";
import { applyTemplate, planForTemplate, selectTemplate, TEMPLATE_MARKER, TEMPLATE_META_PATH, workspaceTemplate, type GameTemplate } from "./templates";
import { isTemplateOwned, planChecklist, renderTasks, templateChecklist, templateContext, templateOriginal, type Task } from "./template-context";
import { RunTracker, type RunMetrics, type RunMode } from "./budget";
import { outline } from "./fastcheck";
import { agentInstructions } from "./prompt";
import { reviewPasses, reviewScreenshots } from "./review";
import { canRun, routeModel, type AgentTask } from "./router";
import { agentTools, FILE_TOOLS, WRITE_TOOLS, type CheckpointResult } from "./tools";
import { emptyRunUsage, estimateTokens, recordUsage, type RunUsage, type SdkUsage } from "./usage";
import { briefAdditions, targetInstructions } from "./prompt-targets";
import assetManifest from "./assets-manifest.json";
import { themeCheck } from "./theme/check";
import { compileThemeSpec, specSummary, themeFileFor } from "./theme/compile";
import { THEME_SPEC_PATH, type ThemeSpec } from "./theme/spec";

export type RunnerDeps = {
  bus: RunBus;
  database?: Database;
  modelFor?: (spec: ModelSpec, apiKey: string) => LanguageModel;
  helperModelFor?: ((spec: ModelSpec, apiKey: string) => LanguageModel) | null;
  sandbox?: () => SandboxClient;
  playtest?: PlaytestConfig | null;
  verify?: (input: { gameId: string; plan: GamePlan | null; label: string; attempt: number }) => Promise<VerifyResult>;
  maxFixRounds?: number;
  visualReview?: boolean;
  maxReviewRounds?: number;
  maxSteps?: number;
  hardMaxSteps?: number;
  settleDelaysMs?: readonly number[];
  timeoutMs?: number;
  templateRetryMs?: number;
  heartbeatMs?: number;
  cancelPollMs?: number;
  syncKit?: boolean;
  templates?: boolean;
  themeCompiler?: boolean;
  onUsage?: (runId: string, usage: RunUsage) => Promise<void> | void;
};

export type RunSummary = { outcome: Outcome; usage: RunUsage; metrics: RunMetrics } | undefined;

export const MAX_STEPS = 50;
export const MAX_OUTPUT_TOKENS = 24_000;
const DELTA_FLUSH_MS = 40;
const BUILD_STEPS = ["Reading the project", "Writing code", "Playtesting", "Saving the version"];
const MAX_TOOL_FAILURES = 6;
const MAX_CONTINUATIONS = 2;
const MAX_SAVES_PER_RUN = 2;
const MAX_IDLE_STEPS = 18;
const MAX_AUTOSAVES = 2;
const AUTOSAVE_RETRY_AFTER_WRITES = 3;
const VERDICT_RANK = { fail: 0, warn: 1, pass: 2 } as const;
const OUT_OF_SPARKS_LINKS = [
  { label: "Get sparks", href: "/settings/billing" },
  { label: "Add your own key", href: "/settings/keys" },
];
const MODEL_SUMMARY_MIN_TOKENS = 1_500;
const MAX_THEME_ROUNDS = 1;
let knownAssets: Set<string> | null = null;
const assetIds = () => (knownAssets ??= new Set((assetManifest as { assets: { id: string }[] }).assets.map((a) => a.id)));

const VERB: Record<FileTool, string> = {
  list_files: "Looking around",
  read_file: "Reading",
  write_file: "Writing",
  replace_text: "Editing",
  edit_file: "Editing",
  delete_file: "Deleting",
};

type Outcome = "settled" | "failed" | "canceled";

export class RunStoppedError extends Error {
  constructor() {
    super("This run was stopped, so it can't save a version.");
    this.name = "RunStoppedError";
  }
}

function friendlyError(error: unknown, spec: ModelSpec, mode: "byok" | "credits"): ProviderErrorInfo {
  return describeProviderError(error, { provider: spec.provider, modelLabel: spec.label, mode });
}

function latestApprovedBrief(thread: ChatMessage[]) {
  for (let i = thread.length - 1; i >= 0; i--) {
    for (const part of thread[i]!.parts) if (part.type === "brief" && part.status === "approved") return part.brief;
  }
  return null;
}

export async function executeRun(runId: string, deps: RunnerDeps): Promise<RunSummary> {
  const database = deps.database ?? db();
  const [loaded] = await database.select().from(agentRuns).where(eq(agentRuns.id, runId)).limit(1);
  if (!loaded || loaded.status !== "running") return;
  let run = loaded;

  const creds = await resolveRunCredentials(run.userId, run.modelId, database);
  if (creds.mode === "unknown-model" || creds.mode === "locked" || creds.mode !== run.billingMode) {
    await failEarly(run, deps, database, "The model for this run is no longer available with your current keys. Try again.");
    return;
  }
  const { spec, apiKey, mode } = creds;

  const [game] = await database.select().from(games).where(eq(games.id, run.gameId)).limit(1);
  if (!game || game.deletedAt) {
    await finishRun({ runId, spec, usage: { inputTokens: 0, outputTokens: 0 }, outcome: "failed", error: "Game deleted" }, database);
    return;
  }

  let sandbox: SandboxClient;
  try {
    sandbox = (deps.sandbox ?? runSandbox)();
    const status = await sandbox.status(game.id);
    if (!status.running) await sandbox.start(game.id);
  } catch {
    await failEarly(run, deps, database, "The game's sandbox couldn't start. Try again in a minute.");
    return;
  }
  if (deps.syncKit !== false) {
    await syncKit(sandbox, game.id).catch((error) => console.error("[agent] kit sync failed", (error as Error)?.message));
  }

  const codeModel = (deps.modelFor ?? chatModel)(spec, apiKey);
  const helperFactory = deps.helperModelFor === undefined ? (deps.modelFor ? null : chatModel) : deps.helperModelFor;
  const helper = (task: AgentTask) => {
    if (!helperFactory || !canRun(task, spec, mode)) return null;
    const route = routeModel(task, spec, mode);
    return { spec: route.spec, model: helperFactory(route.spec, apiKey) };
  };
  const runUsage = emptyRunUsage();
  const usage: TokenUsage = { inputTokens: 0, outputTokens: 0 };
  const helperTotals = new Map<string, { spec: ModelSpec; usage: TokenUsage }>();
  const recordHelper = (helperSpec: ModelSpec, task: AgentTask, sdk: SdkUsage) => {
    recordUsage(runUsage, helperSpec.id, task, sdk);
    const entry = helperTotals.get(helperSpec.id) ?? { spec: helperSpec, usage: { inputTokens: 0, outputTokens: 0 } };
    accumulateUsage(entry.usage, { usage: sdk }, helperSpec);
    helperTotals.set(helperSpec.id, entry);
  };
  const helperCost = () => [...helperTotals.values()].reduce((sum, h) => sum + (h.usage.costMicroUsd ?? 0), 0);
  const combinedUsage = (): TokenUsage => {
    const all: TokenUsage = { ...usage, costMicroUsd: (usage.costMicroUsd ?? 0) + helperCost() };
    for (const { usage: h } of helperTotals.values()) {
      all.inputTokens += h.inputTokens;
      all.outputTokens += h.outputTokens;
      all.cacheReadTokens = (all.cacheReadTokens ?? 0) + (h.cacheReadTokens ?? 0);
      all.cacheWriteTokens = (all.cacheWriteTokens ?? 0) + (h.cacheWriteTokens ?? 0);
      all.reasoningTokens = (all.reasoningTokens ?? 0) + (h.reasoningTokens ?? 0);
    }
    return all;
  };
  const recordHelperUsage = async (outcome: Outcome) => {
    for (const { spec: helperSpec, usage: helperUsage } of helperTotals.values()) {
      await recordRunUsage(
        {
          runId,
          userId: run.userId,
          gameId: run.gameId,
          provider: helperSpec.provider,
          modelId: helperSpec.id,
          paidWith: run.billingMode,
          outcome,
          usage: { ...helperUsage, reportedCostMicroUsd: undefined },
          costMicroUsd: costMicroUsd(helperSpec, helperUsage),
          sparksCharged: 0,
        },
        database,
      ).catch((error) => console.error("[agent] helper usage not recorded", (error as Error)?.message));
    }
  };

  const bus = deps.bus;
  const parts: MessagePart[] = [];
  let chain: Promise<unknown> = Promise.resolve();
  const emit = (event: RunEvent) => {
    chain = chain.then(() => bus.publish(runId, event)).catch((error) => console.error("[agent] publish failed", error));
  };
  const pendingDeltas = new Map<number, string>();
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    if (flushTimer) clearTimeout(flushTimer);
    flushTimer = null;
    for (const [index, text] of pendingDeltas) emit({ type: "delta", index, text });
    pendingDeltas.clear();
  };
  const setPart = (index: number, part: MessagePart) => {
    flush();
    parts[index] = part;
    emit({ type: "part", index, part });
  };
  const pushPart = (part: MessagePart) => {
    setPart(parts.length, part);
    return parts.length - 1;
  };
  const appendText = (index: number, text: string) => {
    const part = parts[index];
    if (!part || (part.type !== "text" && part.type !== "reasoning")) return;
    parts[index] = { ...part, text: part.text + text };
    pendingDeltas.set(index, (pendingDeltas.get(index) ?? "") + text);
    flushTimer ??= setTimeout(flush, DELTA_FLUSH_MS);
  };
  const activity = (a: AgentActivity) => {
    flush();
    emit({ type: "activity", activity: a });
  };
  let build: BuildState = game.currentVersion > 0 ? { status: "ready", version: game.currentVersion } : { status: "empty" };
  const setBuild = (next: BuildState) => {
    build = next;
    flush();
    emit({ type: "build", build });
  };

  const messageId = randomUUID();
  emit({ type: "start", runId, messageId, createdAt: new Date().toISOString() });
  activity({ state: "thinking" });

  const abort = new AbortController();
  let cancelReason: "canceled" | "timeout" | null = null;
  const cancelPoll = setInterval(() => {
    void bus
      .isCanceled(runId)
      .then((yes) => {
        if (yes && !abort.signal.aborted) {
          cancelReason = "canceled";
          abort.abort();
        }
      })
      .catch((error) => console.error("[agent] cancel check failed", (error as Error)?.message ?? error));
  }, deps.cancelPollMs ?? 1000);
  const timeout = setTimeout(() => {
    cancelReason = "timeout";
    abort.abort();
  }, deps.timeoutMs ?? 20 * 60_000);
  let stepCount = 0;
  let beats: Promise<unknown> = Promise.resolve();
  const beat = () => {
    beats = beats
      .then(() => {
        const spent = combinedUsage();
        return database
          .update(agentRuns)
          .set({
            heartbeatAt: new Date(),
            steps: stepCount,
            inputTokens: Math.floor(spent.inputTokens),
            outputTokens: Math.floor(spent.outputTokens),
            costMicroUsd: Math.ceil(spent.costMicroUsd ?? 0),
          })
          .where(
            and(
              eq(agentRuns.id, runId),
              eq(agentRuns.status, "running"),
              exists(database.select({ id: games.id }).from(games).where(and(eq(games.id, agentRuns.gameId), isNull(games.deletedAt)))),
            ),
          )
          .returning({ id: agentRuns.id });
      })
      .then((updated) => {
        if (updated.length === 0 && !abort.signal.aborted) {
          cancelReason = "canceled";
          abort.abort();
        }
      })
      .catch((error) => console.error("[agent] heartbeat failed", error));
  };
  const heartbeat = setInterval(beat, deps.heartbeatMs ?? 30_000);

  let memory: ProjectMemory;
  let thread: ChatMessage[];
  let history: ModelMessage[];
  let context: string;
  let freshTemplate: GameTemplate | null = null;
  let templateWritten: string[] = [];
  let activeTemplate: GameTemplate | null = null;
  let themeSpec: ThemeSpec | null = null;
  const baseline = new Map<string, string>();
  const currentFiles = new Map<string, string>();
  try {
    memory = await loadMemory(game.id, database);
    const listing = await sandbox.listFiles(game.id).catch(() => null);
    if (listing) {
      const decoder = new TextDecoder();
      const refreshed = await refreshFileMap(memory.fileMap, listing, async (path) => {
        try {
          return decoder.decode(await sandbox.readFile(game.id, path));
        } catch {
          return null;
        }
      });
      memory.fileMap = refreshed.map;
    }

    thread = (await listMessages(game.id, database)).map(toChatMessage);
    const answers = thread.flatMap((m) => m.parts.flatMap((p) => (p.type === "ask" && p.answer ? [`${p.question} ${p.answer}`] : [])));
    if (answers.length) memory.notes = addNotes(memory.notes, "decisions", answers.slice(-4));

    const window = selectHistory(thread, memory.summarizedCount);
    if (window.toSummarize.length) {
      memory.summary = mergeSummary(memory.summary, await summarizeTurns(window.toSummarize, helper("summary"), recordHelper, abort.signal));
      memory.summarizedCount = window.summarizedCount;
    }
    history = toModelMessages(window.recent);

    const brief = latestApprovedBrief(thread);
    if (!memory.plan && brief) {
      activity({ state: "working", detail: "Planning the build" });
      const planner = helper("plan");
      const result = await expandBrief(brief, planner?.model ?? null, abort.signal);
      if (result.usage && planner) recordHelper(planner.spec, "plan", result.usage);
      memory.plan = result.plan;
      memory.notes = addNotes(memory.notes, "decisions", [`Approved brief: ${brief.title}. ${brief.pitch}`]);
      const template = deps.templates === false ? null : selectTemplate(brief, memory.plan);
      if (template && !(listing ?? []).some((f) => f.path === "TEMPLATE.md")) {
        activity({ state: "working", detail: `Starting from the ${template.name.toLowerCase()} template` });
        {
          const written = await applyTemplate(sandbox, game.id, template).catch(async (error) => {
            console.error("[agent] template copy failed, retrying", (error as Error)?.message);
            await new Promise((resolve) => setTimeout(resolve, deps.templateRetryMs ?? 1000));
            return applyTemplate(sandbox, game.id, template).catch((retryError) => {
              throw new TemplateCopyError((retryError as Error)?.message ?? "copy failed");
            });
          });
          templateWritten = written;
          for (const path of written) {
            const file = template.files.find((f) => f.path === path);
            if (file) memory.fileMap = noteWrite(memory.fileMap, path, file.content);
          }
          memory.plan = planForTemplate(memory.plan, template);
          memory.notes = addNotes(memory.notes, "decisions", [`Built from the ${template.name} template (TEMPLATE.md): customize it, don't rewrite it`]);
          freshTemplate = template;
          if (template.themeDefaults && deps.themeCompiler !== false) {
            activity({ state: "working", detail: "Theming the world from the brief" });
            try {
              const themer = helper("plan");
              const compiled = await compileThemeSpec({
                brief,
                templateId: template.id,
                model: themer?.model ?? null,
                structured: themer ? themer.spec.provider !== "openrouter" : undefined,
                abortSignal: abort.signal,
              });
              if (compiled.usage && themer) recordHelper(themer.spec, "plan", compiled.usage);
              const file = themeFileFor(template.id, compiled.spec, template.themeDefaults, templateOriginal(template, "src/game/theme.ts") ?? "", assetIds());
              const encoder = new TextEncoder();
              await sandbox.writeFile(game.id, file.path, encoder.encode(file.content));
              await sandbox.writeFile(game.id, THEME_SPEC_PATH, encoder.encode(`${JSON.stringify({ ...compiled.spec, source: compiled.source }, null, 2)}\n`));
              baseline.set(file.path, file.content);
              memory.fileMap = noteWrite(memory.fileMap, file.path, file.content);
              templateWritten.push(THEME_SPEC_PATH);
              themeSpec = compiled.spec;
              memory.notes = addNotes(memory.notes, "decisions", [`Theme: ${specSummary(compiled.spec)}`.slice(0, 300)]);
            } catch (error) {
              console.error("[agent] theme compile failed", (error as Error)?.message);
            }
          }
        }
      }
      pushPart({ type: "plan", plan: memory.plan, source: result.source });
      activity({ state: "thinking" });
    }
    const players = await playerInsights(game.id, database).catch(() => null);
    context = buildContext({ title: game.title, pitch: game.pitch, memory, version: game.currentVersion, players });
    const knownPaths = [...Object.keys(memory.fileMap), ...(listing ?? []).map((f) => f.path)];
    const templateMeta = !freshTemplate && knownPaths.includes(TEMPLATE_MARKER) ? await sandbox.readFile(game.id, TEMPLATE_META_PATH).then((b) => new TextDecoder().decode(b)).catch(() => null) : null;
    activeTemplate = freshTemplate ?? workspaceTemplate(knownPaths, templateMeta);
    if (activeTemplate) {
      const wanted = new Set([...(activeTemplate.context ?? []), ...(activeTemplate.checklist ?? []).map((c) => c.file)]);
      for (const path of wanted) {
        const text = freshTemplate
          ? (baseline.get(path) ?? templateOriginal(activeTemplate, path))
          : await sandbox
              .readFile(game.id, path)
              .then((b) => new TextDecoder().decode(b))
              .catch(() => undefined);
        if (text !== undefined) currentFiles.set(path, text);
      }
    }
  } catch (error) {
    clearInterval(cancelPoll);
    clearInterval(heartbeat);
    clearTimeout(timeout);
    console.error("[agent] could not prepare the run", run.id, (error as Error)?.message ?? error);
    await failEarly(run, deps, database, prepareFailure(error), messageId, "Keep going");
    return;
  }

  const runMode: RunMode = activeTemplate ? (freshTemplate ? "template" : "edit") : game.currentVersion > 0 ? "edit" : "scratch";
  const tracker = new RunTracker(runMode, deps.maxSteps, Date.now(), stepClass(spec), deps.hardMaxSteps);
  const touched = new Set<string>();
  const tasks = (): Task[] =>
    activeTemplate ? templateChecklist(activeTemplate, currentFiles) : runMode === "scratch" ? planChecklist(memory.plan, currentFiles, touched) : [];

  const previous = game.currentVersion > 0 ? game.currentVersion : undefined;
  const changed = new Set<string>();
  let saved: { version: number; label: string } | null = null;
  const steps = (active: number): BuildStep[] =>
    BUILD_STEPS.map((label, i) => ({ label, state: i < active ? "done" : i === active ? "active" : "pending" }));

  let lastSavedVerdict: keyof typeof VERDICT_RANK | null = null;
  const save = async (label: string, auto = false) => {
    const version = await database.transaction(async (tx) => {
      const [owned] = await tx
        .select({ id: games.id })
        .from(games)
        .where(and(eq(games.id, game.id), isNull(games.deletedAt)))
        .for("update");
      const [current] = await tx.select({ status: agentRuns.status }).from(agentRuns).where(eq(agentRuns.id, run.id)).for("update");
      if (!owned || current?.status !== "running") throw new RunStoppedError();
      const [latest] = await tx.select({ n: max(gameVersions.number) }).from(gameVersions).where(eq(gameVersions.gameId, game.id));
      const version = (latest?.n ?? 0) + 1;
      const snapshotKey = `v${version}`;
      await sandbox.snapshot(game.id, snapshotKey);
      await tx.insert(gameVersions).values({
        gameId: game.id,
        number: version,
        label: label.trim().slice(0, 60) || `Version ${version}`,
        prompt: run.prompt.slice(0, 2000),
        status: "ready",
        filesChanged: new Set([...templateWritten, ...changed]).size,
        snapshotKey,
      });
      await tx.update(games).set({ currentVersion: version, status: "ready" }).where(eq(games.id, game.id));
      return version;
    });
    saved = { version, label };
    changed.clear();
    templateWritten = [];
    tracker.onSaved(auto);
    pushPart({ type: "checkpoint", version, label });
    setBuild({ status: "ready", version });
    return version;
  };
  const savedVersion = () => (saved as { version: number } | null)?.version ?? null;

  const config = deps.playtest === undefined ? playtestConfig() : deps.playtest;
  const maxFixRounds = deps.maxFixRounds ?? 2;
  let attempts = 0;
  let fixRounds = 0;
  let reviews = 0;
  const maxReviewRounds = deps.maxReviewRounds ?? 1;

  const verifyOnce = async (label: string) => {
    attempts++;
    const partIndex = pushPart({ type: "playtest", id: `pt-${attempts}`, state: "running", attempt: attempts, checks: [] });
    activity({ state: "working", detail: attempts > 1 ? "Playtesting the fix" : "Playtesting the game" });
    setBuild({ status: "building", version: (previous ?? 0) + 1, steps: steps(2), previousVersion: previous });
    tracker.verify(true);
    let result: VerifyResult;
    try {
      result = deps.verify
        ? await deps.verify({ gameId: game.id, plan: memory.plan, label, attempt: attempts })
        : await verifyGame({ sandbox, gameId: game.id, plan: memory.plan, config: config!, label });
    } catch (error) {
      console.error("[agent] playtest crashed", (error as Error)?.message);
      result = {
        report: { verdict: "pass", checks: [{ id: "browser", label: "Playtest", state: "skip", detail: "The playtester failed to run" }], problems: [] },
        typecheck: { ok: true, errors: [], skipped: "Playtest failed", durationMs: 0 },
        thumbnail: null,
        screenshots: { started: null, input: null },
        durationMs: 0,
      };
    } finally {
      tracker.verify(false);
    }
    const { report } = result;
    const allSkipped = report.checks.every((c) => c.state === "skip");
    const part: PlaytestPart = {
      type: "playtest",
      id: `pt-${attempts}`,
      state: allSkipped ? "skipped" : report.verdict === "pass" ? "passed" : report.verdict === "warn" ? "warned" : "failed",
      attempt: attempts,
      checks: report.checks,
      thumbnail: result.thumbnail ?? undefined,
      durationMs: result.durationMs,
    };
    setPart(partIndex, part);
    return { result, part, partIndex };
  };
  const verifying = () => !!(config?.enabled || deps.verify);
  let themeRounds = 0;
  const checkTheme = (result: VerifyResult, part: PlaytestPart, partIndex: number): string[] => {
    if (!themeSpec || result.report.verdict === "fail") return [];
    const outcome = themeCheck({ spec: themeSpec, screenshot: result.screenshots.input ?? result.screenshots.started, telemetry: result.telemetry, templateId: activeTemplate?.id });
    if (outcome.state === "skip") return [];
    part.checks = [...part.checks, { id: "theme", label: "Matches the theme", state: outcome.state, detail: outcome.issues[0]?.slice(0, 240) }];
    if (outcome.issues.length && part.state === "passed") part.state = "warned";
    setPart(partIndex, part);
    return outcome.issues;
  };
  const recordPlaytestIssues = (problems: string[]) => {
    const issues = problems.map((p) => `Playtest: ${p.split("\n")[0]}`);
    memory.notes = issues.length
      ? addNotes(memory.notes, "issues", issues)
      : removeNotes(memory.notes, "issues", memory.notes.issues.filter((i) => i.startsWith("Playtest:")));
  };

  let saves = 0;
  const checkpoint = async (label: string): Promise<CheckpointResult> => {
    if (saves >= MAX_SAVES_PER_RUN) {
      return {
        saved: false,
        attempt: attempts,
        problems: [],
        note: `Already saved ${saves} versions in this turn. Stop here: reply to the player with what changed and what to try.`,
      };
    }
    const current = savedVersion();
    if (current && changed.size === 0) {
      return { saved: false, attempt: attempts, problems: [], note: `Nothing changed since v${current} was saved. Finish the turn now with a short summary.` };
    }
    let warnings: string[] = [];
    let reviewNotes: string[] | undefined;
    let verdict: keyof typeof VERDICT_RANK = "pass";
    if (verifying()) {
      const { result, part, partIndex } = await verifyOnce(label);
      const { report } = result;
      verdict = report.verdict;

      if (report.verdict === "fail" && fixRounds < maxFixRounds && !abort.signal.aborted) {
        fixRounds++;
        activity({ state: "thinking" });
        return {
          saved: false,
          attempt: attempts,
          problems: report.problems,
          note: `Not saved yet. Fix these problems, then call checkpoint again (${maxFixRounds - fixRounds + 1} attempt(s) left before it saves anyway).`,
        };
      }
      if (current && lastSavedVerdict && VERDICT_RANK[report.verdict] < VERDICT_RANK[lastSavedVerdict]) {
        activity({ state: "thinking" });
        return {
          saved: false,
          attempt: attempts,
          problems: report.problems,
          note: `Not saved: v${current} is better (it ${lastSavedVerdict === "pass" ? "passed" : "only had warnings"}). Fix these, or stop and keep v${current}.`,
        };
      }
      warnings = report.problems;

      const themeIssues = checkTheme(result, part, partIndex);
      if (themeIssues.length && themeRounds < MAX_THEME_ROUNDS && !abort.signal.aborted) {
        themeRounds++;
        activity({ state: "thinking" });
        return {
          saved: false,
          attempt: attempts,
          problems: ["Theme check: the game drifted from the theme spec. Fix these as tasks:", ...themeIssues],
          note: "Not saved yet: fix the theme issues listed, then call checkpoint again.",
        };
      }
      if (themeIssues.length) warnings = [...warnings, ...themeIssues.map((i) => `Theme: ${i}`)];

      const shots = [result.screenshots.started, result.screenshots.input].filter((b): b is Buffer => !!b);
      const reviewer = deps.visualReview === false || report.verdict === "fail" || reviews >= maxReviewRounds + 1 ? null : helper("review");
      if (reviewer && shots.length) {
        reviews++;
        activity({ state: "working", detail: "Reviewing the look" });
        const outcome = await reviewScreenshots({
          model: reviewer.model,
          plan: memory.plan,
          screenshots: shots,
          abortSignal: abort.signal,
          structured: reviewer.spec.provider !== "openrouter",
          vision: reviewer.spec.vision,
        });
        if (outcome.usage) recordHelper(reviewer.spec, "review", outcome.usage);
        const review = outcome.review;
        if (review) {
          part.review = { score: review.score, issues: review.issues };
          reviewNotes = review.issues;
          if (!reviewPasses(review) && reviews <= maxReviewRounds && !abort.signal.aborted) {
            part.state = "warned";
            setPart(partIndex, part);
            activity({ state: "thinking" });
            const low = Object.entries(review.scores).filter(([, v]) => v < 3).map(([k, v]) => `${k} ${v}/5`);
            return {
              saved: false,
              attempt: attempts,
              problems: [`Visual review below the bar (${low.join(", ") || `average ${(review.score / 2).toFixed(1)}/5`}). Fix:`, ...review.issues],
              note: "Not saved yet: polish the look as listed, then call checkpoint again.",
            };
          }
          setPart(partIndex, part);
        }
      }
      recordPlaytestIssues(report.problems);
    }
    setBuild({ status: "building", version: (previous ?? 0) + 1, steps: steps(3), previousVersion: previous });
    activity({ state: "working", detail: "Saving a version" });
    const version = await save(label);
    lastSavedVerdict = verdict;
    saves++;
    activity({ state: "thinking" });
    return {
      saved: true,
      version,
      label,
      playtest: warnings.length
        ? "saved with problems (listed). Fix a listed failure only if it breaks the game; warnings are optional. Don't checkpoint again unless you changed something important."
        : "passed. Finish the turn now with a short summary.",
      warnings: warnings.length ? warnings : undefined,
      review: reviewNotes?.length ? reviewNotes : undefined,
    };
  };

  let autosaves = 0;
  let writesSinceFailedAutosave = Infinity;
  let forcedAutosaveDone = false;
  let autosaveDirty = true;
  const wantsFirstVersion = () => game.currentVersion === 0 && savedVersion() === null;
  const autosave = async (label: string, forced = false): Promise<string | undefined> => {
    if (!wantsFirstVersion() || !autosaveDirty || abort.signal.aborted) return undefined;
    if (forced) {
      if (forcedAutosaveDone) return undefined;
      forcedAutosaveDone = true;
    } else {
      if (autosaves >= MAX_AUTOSAVES || writesSinceFailedAutosave < AUTOSAVE_RETRY_AFTER_WRITES) return undefined;
      autosaves++;
    }
    autosaveDirty = false;
    if (!verifying()) {
      await save(label, true);
      lastSavedVerdict = "pass";
      return `GameSmith saved v${savedVersion()} automatically. Keep going; call checkpoint only for a meaningfully better version.`;
    }
    const { result, part, partIndex } = await verifyOnce(label);
    checkTheme(result, part, partIndex);
    if (result.report.verdict === "fail") {
      writesSinceFailedAutosave = 0;
      activity({ state: "thinking" });
      return `Automatic save skipped: the playtest found problems. Fix them next: ${result.report.problems.slice(0, 3).join(" | ")}`;
    }
    recordPlaytestIssues(result.report.problems);
    await save(label, true);
    lastSavedVerdict = result.report.verdict;
    activity({ state: "thinking" });
    return `GameSmith saved v${savedVersion()} automatically (it plays${result.report.verdict === "warn" ? ", with warnings" : ""}). Keep improving; call checkpoint only when it is meaningfully better.`;
  };
  const readyForAutosave = (compileErrors: number) => {
    if (compileErrors > 0 || !wantsFirstVersion()) return false;
    const list = tasks();
    if (activeTemplate) return list.length > 0 && list[0]!.done;
    if (runMode !== "scratch" || !touched.has("src/main.ts")) return false;
    const required = list.filter((t) => !t.optional);
    return required.length > 0 && required.filter((t) => t.done).length / required.length >= 0.75;
  };

  const originalOf = (template: GameTemplate | null, path: string) => baseline.get(path) ?? (template ? templateOriginal(template, path) : undefined);
  const restore = async (paths: Iterable<string>, untouched = false) => {
    const done: string[] = [];
    for (const path of paths) {
      const original = untouched ? (activeTemplate ? templateOriginal(activeTemplate, path) : undefined) : originalOf(activeTemplate, path);
      if (original === undefined) {
        await sandbox.deleteFile(game.id, path).catch(() => null);
        currentFiles.delete(path);
        memory.fileMap = noteDelete(memory.fileMap, path);
      } else {
        await sandbox.writeFile(game.id, path, new TextEncoder().encode(original));
        currentFiles.set(path, original);
        memory.fileMap = noteWrite(memory.fileMap, path, original);
      }
      changed.add(path);
      done.push(path);
    }
    return done;
  };
  const trySave = async (label: string, how: string, force = false) => {
    if (verifying()) {
      const { result, part, partIndex } = await verifyOnce(label);
      if (result.report.verdict === "fail" && !force) return { saved: false, errors: result.typecheck.errors };
      const themeIssues = checkTheme(result, part, partIndex);
      recordPlaytestIssues([...result.report.problems, ...themeIssues.map((i) => `Theme: ${i}`)]);
      lastSavedVerdict = result.report.verdict;
    }
    await save(label, true);
    tracker.metrics.salvaged = how;
    return { saved: true, errors: [] as string[] };
  };
  const finalizeVersion = async () => {
    if (savedVersion() !== null) return;
    if (game.currentVersion > 0) {
      if (changed.size > 0 && verifying()) await trySave("Latest changes", "edit");
      return;
    }
    if (changed.size === 0 && !freshTemplate) return;
    const first = await trySave("First playable", "as-is");
    if (first.saved || !activeTemplate) return;

    const template = activeTemplate;
    const errorFiles = (errors: string[]) => new Set(errors.map((e) => e.split(":")[0]!).filter((p) => p.startsWith("src/")));
    const templatePaths = () => [...new Set([...template.files.map((f) => f.path).filter((p) => p.startsWith("src/")), ...[...touched].filter((p) => p.startsWith("src/") && !templateOriginal(template, p))])];
    const steps: { how: string; untouched?: boolean; base?: boolean; paths: () => string[] }[] = [
      { how: "restored template modules", paths: () => [...changed].filter((p) => isTemplateOwned(template, p)) },
      { how: "restored broken files", paths: () => [...errorFiles(first.errors)].filter((p) => !p.startsWith("src/kit/")) },
      { how: "restored the template", base: true, paths: templatePaths },
      ...(baseline.size ? [{ how: "restored the untouched template", base: true, untouched: true, paths: () => [...new Set([...templatePaths(), ...baseline.keys()])] }] : []),
    ];
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i]!;
      const paths = step.paths().filter((p) => {
        const original = step.untouched ? templateOriginal(template, p) : originalOf(template, p);
        return original === undefined ? touched.has(p) : currentFiles.get(p) !== original || changed.has(p);
      });
      if (!paths.length) continue;
      const restored = await restore(paths, step.untouched);
      const last = i === steps.length - 1;
      const attempt = await trySave(step.base ? "Template base" : "First playable", step.how, last);
      if (attempt.saved) {
        pushPart({
          type: "notice",
          text: step.base
            ? themeSpec && !step.untouched
              ? "The changes in this turn didn't run, so GameSmith saved the re-themed template without them. Ask again to add the rest."
              : "The changes in this turn didn't run, so GameSmith saved the working template instead. Ask again to re-theme it."
            : `Some edits broke the game, so GameSmith put back ${restored.length === 1 ? restored[0] : `${restored.length} files`} from the template and saved the rest.`,
        });
        return;
      }
    }
  };

  let outOfSparks = false;
  let segmentBase: TokenUsage = { inputTokens: 0, outputTokens: 0, costMicroUsd: 0 };
  const budget: StopCondition<ReturnType<typeof agentTools>> = async ({ steps: done }) => {
    const sofar: TokenUsage = { inputTokens: segmentBase.inputTokens, outputTokens: segmentBase.outputTokens, costMicroUsd: segmentBase.costMicroUsd ?? 0 };
    for (const s of done) accumulateUsage(sofar, s, spec);
    sofar.costMicroUsd = (sofar.costMicroUsd ?? 0) + helperCost();
    const last = done.at(-1);
    const lastCost = last ? sparksForCost(costMicroUsd(spec, { inputTokens: last.usage?.inputTokens ?? 0, outputTokens: last.usage?.outputTokens ?? 0 })) : 0;
    const needed = Math.max(1, lastCost);
    let left = runAllowance(run, spec, sofar);
    if (left <= needed && run.billingMode === "credits") {
      const extended = await extendRun({ runId: run.id, spec, sparks: Math.max(runBudgetSparks(spec), needed * 2) }, database).catch((error) => {
        console.error("[agent] couldn't hold more sparks", (error as Error)?.message);
        return null;
      });
      if (extended?.added) {
        run = extended.run;
        left = runAllowance(run, spec, sofar);
      }
    }
    outOfSparks = left <= needed;
    return outOfSparks;
  };
  const stopForBudget = async () => {
    segmentBase = { ...usage };
    return budget({ steps: [] } as unknown as Parameters<typeof budget>[0]);
  };
  let toolFailures = 0;
  let stuck = false;
  let idleSteps = 0;
  const notStuck: StopCondition<ReturnType<typeof agentTools>> = ({ steps: done }) => {
    const last = done.at(-1);
    const progressed = last?.toolCalls.some((c) => !!c && (WRITE_TOOLS.has(c.toolName) || c.toolName === "checkpoint" || c.toolName === "update_plan" || c.toolName === "generate_asset")) ?? false;
    idleSteps = progressed ? 0 : idleSteps + 1;
    stuck = toolFailures >= MAX_TOOL_FAILURES || idleSteps >= MAX_IDLE_STEPS;
    return stuck;
  };

  const textIndex = new Map<string, number>();
  const reasoningStart = new Map<string, number>();
  const toolIndex = new Map<string, number>();
  let errorMessage: ProviderErrorInfo | null = null;
  let outcome: Outcome = "settled";
  let currentStep = 0;
  const initialCount = history.length;
  const cacheable = spec.provider === "anthropic" || spec.provider === "openrouter";

  const templateReadGuard = (path: string) => {
    const template = activeTemplate;
    if (!template || !isTemplateOwned(template, path)) return null;
    tracker.onRead(true);
    const original = templateOriginal(template, path) ?? "";
    return {
      note: `${path} is template-owned and works as is: you don't need its code. Restyle through theme.ts/config.ts and put new behavior in the editable files (see the template instructions), using the public API below. If you truly need its code, ask for it again or read a line range.`,
      outline: outline(path, original).join("\n"),
    };
  };
  const assetsMode = await assetAvailability(run.userId, database)
    .then((a) => a.mode)
    .catch(() => "unavailable" as const);
  const tools = agentTools({
    gameId: game.id,
    sandbox,
    checkpoint,
    step: () => currentStep,
    onChange: (path, content) => {
      changed.add(path);
      touched.add(path);
      autosaveDirty = true;
      writesSinceFailedAutosave++;
      if (content === null) currentFiles.delete(path);
      else currentFiles.set(path, content);
      memory.fileMap = content === null ? noteDelete(memory.fileMap, path) : noteWrite(memory.fileMap, path, content);
    },
    afterChange: async (_path, _content, check) => {
      tracker.onWrite(check.errors.length);
      const out: Record<string, unknown> = {};
      if (readyForAutosave(check.errors.length)) {
        const note = await autosave(activeTemplate ? "First playable" : "First playable build");
        if (note) out.autosave = note;
      }
      const list = tasks();
      if (list.length) out.tasks = renderTasks(list, savedVersion());
      return out;
    },
    readGuard: (path) => {
      if (changed.has(path)) return null;
      if (path.startsWith("src/kit/") && path.endsWith(".ts")) {
        const source = localKit()?.files.find((f) => f.path === path);
        if (!source) return null;
        tracker.onRead(true);
        return {
          note: `${path} is the GameSmith kit, documented in your instructions: use it, don't read it. Its exports are below. If you truly need its code, ask for it again or read a line range.`,
          outline: outline(path, source.content).join("\n"),
        };
      }
      return templateReadGuard(path);
    },
    onEditFailure: (reason) => tracker.onEditFailure(reason),
    updatePlan: async (changes) => {
      if (!memory.plan) throw new Error("There is no plan yet. Propose a brief first.");
      memory.plan = planSchema.parse({ ...memory.plan, hook: memory.plan.hook || memory.plan.coreLoop.slice(0, 240), ...changes });
      pushPart({ type: "plan", plan: memory.plan, source: "model" });
      return memory.plan;
    },
    assets: assetsMode === "unavailable" ? undefined : {
      ownerId: run.userId,
      gameId: game.id,
      runId: run.id,
      artDirection: () => memory.plan?.artDirection ?? "",
      signal: abort.signal,
      pushPart: (part) => pushPart(part),
      setPart: (index, part) => setPart(index, part),
      onHoldMoved: (granted, purchased) => {
        run.reservedGranted -= granted;
        run.reservedPurchased -= purchased;
      },
      pipeline: { sandbox },
    },
    remember: async (notes) => {
      if (notes.decisions) memory.notes = addNotes(memory.notes, "decisions", notes.decisions);
      if (notes.preferences) memory.notes = addNotes(memory.notes, "preferences", notes.preferences);
      if (notes.issues) memory.notes = addNotes(memory.notes, "issues", notes.issues);
      if (notes.fixed) memory.notes = removeNotes(memory.notes, "issues", notes.fixed);
    },
  });
  for (const [name, t] of Object.entries(tools) as [string, { execute?: (input: unknown, options: unknown) => Promise<unknown> }][]) {
    const execute = t.execute;
    if (!execute) continue;
    t.execute = async (input, options) => {
      if (name === "read_file") tracker.onRead();
      let output: unknown;
      try {
        output = await execute(input, options);
      } catch (error) {
        const note = tracker.notice(savedVersion());
        if (note && error instanceof Error) error.message = `${error.message}\n\n${note}`;
        throw error;
      }
      const note = tracker.notice(savedVersion());
      return note && output && typeof output === "object" && !Array.isArray(output) ? { ...output, budget: note } : output;
    };
  }
  let conversation = history;
  let cutOffContinuations = 0;

  try {
    for (;;) {
      const stepsLeft = tracker.budget.maxSteps - stepCount;
      if (stepsLeft <= 0) break;
      let lastFinish: string | undefined;
      segmentBase = { ...usage };
      const result = streamText({
        model: codeModel,
        instructions: agentInstructions(
          context,
          targetInstructions(game.targets, game.orientation) +
            briefAdditions(game.targets, game.orientation) +
            `\n\n${ASSETS_DOCS}` +
            (activeTemplate ? `\n\n${templateContext(activeTemplate, currentFiles, activeTemplate === freshTemplate, themeSpec)}` : ""),
        ),
        messages: conversation,
        tools,
        prepareStep: async ({ messages: stepMessages, stepNumber }) => {
          currentStep = stepNumber;
          if (tracker.wrapUp && changed.size > 0) await autosave("Playable build", true);
          let next = compactSteps(stepMessages, initialCount, stepNumber);
          if (cacheable) next = withCacheBreakpoint(next);
          return next === stepMessages ? undefined : { messages: next };
        },
        stopWhen: [isStepCount(stepsLeft), hasToolCall(ASK_TOOL, BRIEF_TOOL), budget, notStuck],
        abortSignal: abort.signal,
        maxOutputTokens: Math.min(spec.maxOutput, MAX_OUTPUT_TOKENS),
        maxRetries: 3,
      });

      for await (const part of result.stream) {
        switch (part.type) {
          case "text-start":
            textIndex.set(part.id, pushPart({ type: "text", text: "", streaming: true }));
            break;
          case "text-delta": {
            const index = textIndex.get(part.id) ?? pushPart({ type: "text", text: "", streaming: true });
            textIndex.set(part.id, index);
            appendText(index, part.text);
            break;
          }
          case "text-end": {
            const index = textIndex.get(part.id);
            const current = index === undefined ? undefined : parts[index];
            if (index !== undefined && current?.type === "text") {
              const text = stripLeakedToolMarkup(current.text);
              setPart(index, { type: "text", text: text.trim() ? text : "" });
            }
            break;
          }
          case "reasoning-start":
            reasoningStart.set(part.id, Date.now());
            textIndex.set(`r:${part.id}`, pushPart({ type: "reasoning", text: "", streaming: true }));
            activity({ state: "thinking" });
            break;
          case "reasoning-delta": {
            const index = textIndex.get(`r:${part.id}`);
            if (index !== undefined) appendText(index, part.text);
            break;
          }
          case "reasoning-end": {
            const index = textIndex.get(`r:${part.id}`);
            const current = index === undefined ? undefined : parts[index];
            if (index !== undefined && current?.type === "reasoning") {
              const seconds = Math.max(1, Math.round((Date.now() - (reasoningStart.get(part.id) ?? Date.now())) / 1000));
              setPart(index, { type: "reasoning", text: current.text, seconds });
            }
            break;
          }
          case "tool-call": {
            const input = (part.input ?? {}) as Record<string, unknown>;
            if (FILE_TOOLS.has(part.toolName)) {
              const tool = part.toolName as FileTool;
              const file = typeof input.path === "string" ? input.path : "";
              toolIndex.set(part.toolCallId, pushPart({ type: "tool", id: part.toolCallId, tool, state: "running", path: file }));
              activity({ state: "working", detail: file ? `${VERB[tool]} ${file}` : VERB[tool] });
              if (WRITE_TOOLS.has(tool) && (build as BuildState).status !== "building") {
                setBuild({ status: "building", version: (previous ?? 0) + 1, steps: steps(1), previousVersion: previous });
              }
            } else if (part.toolName === ASK_TOOL) {
              pushPart({
                type: "ask",
                id: part.toolCallId,
                question: String(input.question ?? ""),
                hint: typeof input.hint === "string" ? input.hint : undefined,
                options: Array.isArray(input.options) ? (input.options as { id: string; label: string; description?: string }[]) : [],
              });
              activity({ state: "waiting" });
            } else if (part.toolName === BRIEF_TOOL) {
              const brief = (input as { brief?: unknown }).brief;
              if (brief) pushPart({ type: "brief", brief: normalizeBrief(brief), status: "proposed" });
              activity({ state: "waiting" });
            }
            break;
          }
          case "tool-result": {
            toolFailures = 0;
            const index = toolIndex.get(part.toolCallId);
            const output = (part.output ?? {}) as { added?: number; removed?: number; path?: string };
            if (index !== undefined) {
              const current = parts[index];
              if (current?.type === "tool") setPart(index, { ...current, state: "done", path: output.path ?? current.path, added: output.added, removed: output.removed });
            }
            activity({ state: "thinking" });
            break;
          }
          case "tool-error": {
            toolFailures++;
            const index = toolIndex.get(part.toolCallId);
            const message = part.error instanceof Error ? part.error.message : String(part.error);
            const current = index === undefined ? undefined : parts[index];
            if (index !== undefined && current?.type === "tool") setPart(index, { ...current, state: "error", error: message.split("\n")[0]!.slice(0, 200) });
            activity({ state: "thinking" });
            break;
          }
          case "finish-step":
            lastFinish = part.finishReason;
            stepCount++;
            tracker.onStep();
            accumulateUsage(usage, part, spec);
            recordUsage(runUsage, spec.id, "code", part.usage as SdkUsage);
            beat();
            break;
          case "error":
            errorMessage = friendlyError(part.error, spec, creds.mode);
            console.error("[agent] model error", run.id, (part.error as Error)?.message ?? part.error);
            break;
          case "abort":
            break;
        }
      }
      if (errorMessage || abort.signal.aborted || stuck || outOfSparks) break;
      let nudge: string | null = null;
      if (lastFinish === "length" && cutOffContinuations < MAX_CONTINUATIONS && stepCount < tracker.budget.maxSteps) {
        cutOffContinuations++;
        nudge =
          "(GameSmith: your last reply was cut off at the output limit and its unfinished tool call was dropped. Don't draft code in your reasoning: write each file directly with write_file, one module per call, each under ~400 lines. Continue.)";
      } else if (stepCount >= tracker.budget.maxSteps && wantsFirstVersion() && !(await stopForBudget())) {
        const extra = tracker.extend();
        if (extra > 0) {
          activity({ state: "working", detail: "Still building" });
          nudge = `(GameSmith: the step budget ran out before a playable version was saved, so you get ${extra} more steps (${tracker.budget.maxSteps} in total, the hard limit is ${tracker.budget.hardCap}). Finish the core loop, call checkpoint as soon as it runs, then stop.)`;
        }
      }
      if (!nudge) break;
      const response = await result.response;
      conversation = [...conversation, ...response.messages, { role: "user", content: nudge }];
    }
  } catch (error) {
    if (!abort.signal.aborted) {
      errorMessage = friendlyError(error, spec, creds.mode);
      console.error("[agent] run failed", run.id, (error as Error)?.message ?? error);
      void reportError(error, { source: "agent", tags: { kind: "run", runId: run.id } });
    }
  } finally {
    clearInterval(cancelPoll);
    clearInterval(heartbeat);
    clearTimeout(timeout);
    flush();
  }

  if (cancelReason !== "canceled") {
    await finalizeVersion().catch((error) => {
      console.error("[agent] final save failed", (error as Error)?.message ?? error);
      void reportError(error, { source: "agent", tags: { kind: "final-save", runId: run.id } });
    });
  }

  if (cancelReason === "canceled") outcome = "canceled";
  else if (errorMessage || cancelReason === "timeout") outcome = "failed";

  parts.forEach((part, index) => {
    if (part.type === "tool" && part.state === "running") setPart(index, { ...part, state: "error", error: "Stopped" });
    else if ((part.type === "text" || part.type === "reasoning") && part.streaming) setPart(index, { ...part, streaming: false });
    else if (part.type === "playtest" && part.state === "running") setPart(index, { ...part, state: "skipped" });
  });
  const live = (saved as { version: number } | null)?.version ?? previous;
  if (cancelReason === "canceled") {
    pushPart({
      type: "notice",
      text: live ? `Stopped. v${live} is still live; edits made so far stay in the files.` : "Stopped before the first build. Edits made so far stay in the files.",
    });
  } else if (cancelReason === "timeout") {
    pushPart({ type: "error", message: "This run took too long and was stopped.", detail: "Ask again to continue from where it left off." });
  } else if (errorMessage) {
    pushPart({ type: "error", message: errorMessage.message, action: errorMessage.action });
  } else if (outOfSparks) {
    pushPart({
      type: "notice",
      text: `Paused: you're out of sparks for now. ${live ? `v${live} is saved and your` : "Your"} work so far is kept. Get more sparks, add your own API key, or pick a cheaper model, then keep going.`,
      links: OUT_OF_SPARKS_LINKS,
      retry: "Keep going",
    });
  } else if (stuck) {
    pushPart({ type: "notice", text: "Stopped: Smith was going in circles (failed edits or re-reading without changes). Ask again and it will take a fresh look." });
  } else if (stepCount >= tracker.budget.maxSteps && savedVersion() === null) {
    pushPart({ type: "notice", text: `Paused after ${tracker.budget.maxSteps} steps without a saved version. Keep going and Smith picks up where it left off.`, retry: "Keep going" });
  }
  if (changed.size > 0) {
    pushPart({ type: "notice", text: "Some changes are live in the preview but not saved as a version yet." });
  }

  const finalParts = parts.filter((p) => !(p.type === "text" && !p.text.trim()));
  beat();
  await beats;
  try {
    if (finalParts.length > 0) {
      await database.insert(messages).values({ id: messageId, gameId: game.id, runId, role: "assistant", parts: finalParts });
    }
    await saveMemory(game.id, memory, database).catch((error) => console.error("[agent] memory save failed", error));
    await database
      .update(games)
      .set({ status: (await currentVersion(database, game.id)) > 0 ? "ready" : "draft" })
      .where(eq(games.id, game.id));
  } finally {
    const settled = await settleRun(
      {
        runId,
        spec,
        usage: combinedUsage(),
        modelUsage: usage,
        outcome,
        error: errorMessage?.message,
        errorCode: errorMessage?.code,
        runMode: tracker.metrics.writes > 0 || savedVersion() !== null ? runMode : null,
      },
      database,
      deps.settleDelaysMs ? { delaysMs: deps.settleDelaysMs } : {},
    );
    if (settled.how !== "settled") {
      outcome = "failed";
      const part: MessagePart = { type: "error", message: SETTLE_FAILED_MESSAGE, retry: "Keep going" };
      pushPart(part);
      await database
        .insert(messages)
        .values({ id: messageId, gameId: game.id, runId, role: "assistant", parts: [...finalParts, part] })
        .onConflictDoUpdate({ target: messages.id, set: { parts: [...finalParts, part] } })
        .catch((error) => console.error("[agent] could not save the settle notice", (error as Error)?.message ?? error));
    }
    if (settled.how === "settled") await recordHelperUsage(outcome);
  }
  await Promise.resolve(deps.onUsage?.(runId, runUsage)).catch((error) => console.error("[agent] usage hook failed", error));

  const finalVersion = await currentVersion(database, game.id);
  setBuild(finalVersion > 0 ? { status: "ready", version: finalVersion } : { status: "empty" });
  const waiting = finalParts.some((p) => (p.type === "ask" && !p.answer) || (p.type === "brief" && p.status === "proposed"));
  activity(waiting && outcome === "settled" ? { state: "waiting" } : { state: "idle" });
  emit({ type: "done", status: outcome });
  await chain;
  console.info("[agent] run metrics", runId, JSON.stringify({ ...tracker.metrics, outcome, inputTokens: runUsage.total.inputTokens, outputTokens: runUsage.total.outputTokens }));
  return { outcome, usage: runUsage, metrics: tracker.metrics };
}

async function summarizeTurns(
  turns: ChatMessage[],
  summarizer: { spec: ModelSpec; model: LanguageModel } | null,
  record: (spec: ModelSpec, task: AgentTask, usage: SdkUsage) => void,
  abortSignal: AbortSignal,
): Promise<string> {
  const extract = extractiveSummary(turns);
  if (!summarizer || estimateTokens(extract) < MODEL_SUMMARY_MIN_TOKENS) return extract;
  try {
    const result = await generateText({
      model: summarizer.model,
      instructions:
        "Summarize this part of a conversation between a player and Smith, an AI that builds a browser game. Output 3 to 10 short lines starting with '- '. Keep: what the player asked for, decisions, preferences, what was built and saved, unresolved problems. Drop chit-chat.",
      prompt: extract,
      maxOutputTokens: 800,
      maxRetries: 1,
      abortSignal: AbortSignal.any([abortSignal, AbortSignal.timeout(30_000)]),
    });
    record(summarizer.spec, "summary", result.totalUsage as SdkUsage);
    return result.text.trim() || extract;
  } catch {
    return extract;
  }
}

async function currentVersion(database: Database, gameId: string): Promise<number> {
  const [row] = await database.select({ v: games.currentVersion }).from(games).where(eq(games.id, gameId)).limit(1);
  return row?.v ?? 0;
}

class TemplateCopyError extends Error {}

export function prepareFailure(error: unknown): string {
  if (error instanceof TemplateCopyError) return "Smith couldn't copy the starter template into your game. Your files are safe. Try again.";
  if (error instanceof SandboxError || (error instanceof TypeError && /fetch/i.test(error.message))) {
    return "The game's sandbox didn't answer, so Smith couldn't start. Try again in a moment.";
  }
  return "The agent couldn't load this game's project. Try again.";
}

async function failEarly(run: AgentRun, deps: RunnerDeps, database: Database, message: string, messageId = randomUUID(), retry?: string) {
  const spec = getModel(run.modelId) ?? modelOrDefault(null);
  await deps.bus.publish(run.id, { type: "start", runId: run.id, messageId, createdAt: new Date().toISOString() });
  const part: MessagePart = { type: "error", message, ...(retry ? { retry } : {}) };
  await deps.bus.publish(run.id, { type: "part", index: 0, part });
  await database.insert(messages).values({ id: messageId, gameId: run.gameId, runId: run.id, role: "assistant", parts: [part] });
  await finishRun({ runId: run.id, spec, usage: { inputTokens: 0, outputTokens: 0 }, outcome: "failed", error: message }, database);
  await deps.bus.publish(run.id, { type: "activity", activity: { state: "idle" } });
  await deps.bus.publish(run.id, { type: "done", status: "failed" });
}
