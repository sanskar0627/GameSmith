/**
 * End-to-end game generation through the real agent runner: real Postgres,
 * real sandbox manager + preview proxy, real headless-Chrome playtests, and
 * either a real model (OpenRouter BYOK key from PLATFORM_OPENROUTER_API_KEY)
 * or a scripted fake model that writes a reference game through the tools.
 *
 *   DATABASE_URL=postgres://.../gamesmith_test_a \
 *   npx tsx --conditions=react-server scripts/brain/generate.mts <name> "<prompt>" [--model openrouter/x-ai/grok-4.7] [--edit "<follow-up>"] [--fake <fixture>] [--game <id> (continue an existing game: prompt is the edit)]
 *
 * Writes results/<name>.json and screenshots under PLAYTEST_SHOTS_DIR.
 * Dev tool only: never point it at a production database.
 */
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

import nextEnv from "@next/env";

nextEnv.loadEnvConfig(process.cwd());

const args = process.argv.slice(2);
const name = args[0]!;
const prompt = args[1]!;
const flag = (f: string) => {
  const i = args.indexOf(f);
  return i >= 0 ? args[i + 1] : undefined;
};
const modelId = flag("--model") ?? "openrouter/x-ai/grok-4.7";
const edit = flag("--edit");
const fake = flag("--fake");
const maxRuns = Number(flag("--runs") ?? 5);
const outDir = process.env.RESULTS_DIR ?? "/home/claude/shots/brain/results";
mkdirSync(outDir, { recursive: true });

if (!/_test(_[a-z0-9]+)?$/.test(new URL(process.env.DATABASE_URL ?? "postgres://x/none").pathname)) {
  throw new Error("Point DATABASE_URL at a *_test database for this script.");
}

const { eq } = await import("drizzle-orm");
const { db } = await import("@/lib/db");
const { games, gameVersions, messages, users, agentRuns } = await import("@/lib/db/schema");
const { MemoryBus } = await import("@/lib/server/agent/bus");
const { setAgentRuntimeForTests } = await import("@/lib/server/agent/queue");
const { executeRun } = await import("@/lib/server/agent/runner");
const { createRun } = await import("@/lib/server/agent/service");
const { saveProviderKey } = await import("@/lib/server/keys");
const { runSandbox } = await import("@/lib/server/sandbox/service");
const { getModel } = await import("@/lib/ai/models");
const { costMicroUsd } = await import("@/lib/billing/pricing");
const { effectiveInputTokens } = await import("@/lib/server/agent/usage");
type RunUsage = import("@/lib/server/agent/usage").RunUsage;
type MessagePart = import("@/lib/workspace/types").MessagePart;

const existing = flag("--game");
const userId = existing ? (await db().select().from(games).where(eq(games.id, existing)))[0]!.ownerId : `user_gen_${name}`;
if (!existing) {
  await db().delete(users).where(eq(users.id, userId));
  await db().insert(users).values({ id: userId, email: `${name}@gen.test`, name });
}
const key = process.env.PLATFORM_OPENROUTER_API_KEY;
if (!fake && !existing) {
  if (!key) throw new Error("PLATFORM_OPENROUTER_API_KEY is not set");
  // BYOK: the run uses the key as the player's own (0 sparks), exercising the BYOK path.
  await saveProviderKey(userId, "openrouter", key, { verify: async () => ({ ok: true }) });
}
const [game] = existing
  ? await db().select().from(games).where(eq(games.id, existing))
  : await db().insert(games).values({ ownerId: userId, title: name, pitch: prompt.slice(0, 280), modelId }).returning();
if (!existing) await db().insert(messages).values({ gameId: game!.id, role: "user", parts: [{ type: "text", text: prompt }] });

const bus = new MemoryBus();
const usages: { runId: string; usage: RunUsage }[] = [];

/* --- Scripted fake model: writes a fixture game through the real tools --- */
let fakeModel: import("ai").LanguageModel | undefined;
if (fake) {
  const { MockLanguageModelV4 } = await import("ai/test");
  const { simulateReadableStream } = await import("ai");
  const dir = join("tests/fixtures/games", fake);
  const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  const kit = walk("sandbox/template/files/src/kit").map((f) => [relative("sandbox/template/files", f), readFileSync(f, "utf8")] as const);
  const files = walk(dir).map((f) => [relative(dir, f), readFileSync(f, "utf8")] as const);
  const usage = (i: number, o: number) => ({ inputTokens: { total: i, noCache: i, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: o, text: o, reasoning: undefined } });
  type Chunk = import("@ai-sdk/provider").LanguageModelV4StreamPart;
  const step = (chunks: Chunk[]): Chunk[] => [...chunks, { type: "finish", finishReason: { unified: "tool-calls", raw: undefined }, usage: usage(1000, 100) }];
  const call = (id: string, tool: string, input: unknown): Chunk => ({ type: "tool-call", toolCallId: id, toolName: tool, input: JSON.stringify(input) });
  const steps: Chunk[][] = [
    // The kit in the shared image may be older than this branch: ship the current one.
    step(kit.map(([p, c], i) => call(`k${i}`, "write_file", { path: p, content: c }))),
    step(files.map(([p, c], i) => call(`f${i}`, "write_file", { path: p, content: c }))),
    step([call("cp", "checkpoint", { label: `${fake} reference` })]),
    [{ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: "Built the reference game." }, { type: "text-end", id: "t" }, { type: "finish", finishReason: { unified: "stop", raw: undefined }, usage: usage(1000, 20) }],
  ];
  let n = 0;
  fakeModel = new MockLanguageModelV4({
    doStream: async () => ({ stream: simulateReadableStream<Chunk>({ chunks: steps[Math.min(n++, steps.length - 1)]!, chunkDelayInMs: null, initialDelayInMs: null }) }),
  });
}

setAgentRuntimeForTests({
  bus,
  inline: (runId) =>
    executeRun(runId, {
      bus,
      sandbox: runSandbox,
      ...(fakeModel ? { modelFor: () => fakeModel!, helperModelFor: null } : {}),
      onUsage: (id, usage) => void usages.push({ runId: id, usage }),
    }),
});

async function lastAssistant(): Promise<MessagePart[]> {
  const rows = await db().select().from(messages).where(eq(messages.gameId, game!.id)).orderBy(messages.createdAt);
  return rows.filter((r) => r.role === "assistant").at(-1)?.parts ?? [];
}

const log: Record<string, unknown>[] = [];
async function turn(input: Parameters<typeof createRun>[2], label: string) {
  const started = Date.now();
  const { runId } = await createRun(userId, game!.id, input);
  // Inline runs execute in the background: wait for the run row to settle.
  for (;;) {
    await new Promise((r) => setTimeout(r, 1000));
    const [row] = await db().select().from(agentRuns).where(eq(agentRuns.id, runId));
    if (row && row.status !== "running") break;
  }
  await new Promise((r) => setTimeout(r, 300));
  const parts = await lastAssistant();
  const [run] = await db().select().from(agentRuns).where(eq(agentRuns.id, runId));
  const u = usages.find((x) => x.runId === runId)?.usage;
  let costUsd = 0;
  for (const [id, mu] of Object.entries(u?.byModel ?? {})) {
    const spec = getModel(id);
    if (spec) costUsd += costMicroUsd(spec, { inputTokens: Math.round(effectiveInputTokens(spec, mu)), outputTokens: mu.outputTokens }) / 1e6;
  }
  const entry = {
    label,
    runId,
    status: run?.status,
    error: run?.error,
    seconds: Math.round((Date.now() - started) / 1000),
    steps: run?.steps,
    usage: u,
    estCostUsd: Number(costUsd.toFixed(4)),
    parts: parts.map((p) =>
      p.type === "text" ? { type: "text", text: p.text.slice(0, 400) } : p.type === "tool" ? { type: "tool", tool: p.tool, path: p.path, state: p.state, error: p.error } : p.type === "playtest" ? { ...p, thumbnail: p.thumbnail ? "(jpeg)" : undefined } : p,
    ),
  };
  log.push(entry);
  console.log(`[${name}] ${label}: ${entry.status} in ${entry.seconds}s, ${entry.steps} steps, in ${u?.total.inputTokens ?? 0} (cache read ${u?.total.cacheReadTokens ?? 0}) out ${u?.total.outputTokens ?? 0}, ~$${entry.estCostUsd}`);
  for (const p of parts) if (p.type === "playtest") console.log(`   playtest #${p.attempt} ${p.state}: ${p.checks.map((c) => `${c.id}=${c.state}`).join(" ")}`);
  if (run?.error) console.log(`   error: ${run.error}`);
  return parts;
}

let parts = existing ? await turn({ kind: "prompt", text: prompt }, `edit: ${prompt}`) : await turn({ kind: "resume" }, "first prompt");
for (let i = 1; i < maxRuns; i++) {
  const ask = parts.find((p): p is Extract<MessagePart, { type: "ask" }> => p.type === "ask" && !p.answer);
  const brief = parts.find((p) => p.type === "brief" && p.status === "proposed");
  if (ask) parts = await turn({ kind: "answer", askId: ask.id, value: ask.options[0]!.label }, `answer: ${ask.options[0]!.label}`);
  else if (brief) parts = await turn({ kind: "approve" }, "approve brief");
  else {
    const [g] = await db().select().from(games).where(eq(games.id, game!.id));
    if ((g?.currentVersion ?? 0) > 0) break;
    parts = await turn({ kind: "prompt", text: "Keep going: build it and save a playable version." }, "nudge");
  }
}
if (edit) await turn({ kind: "prompt", text: edit }, `edit: ${edit}`);

const versions = await db().select().from(gameVersions).where(eq(gameVersions.gameId, game!.id));
const totalCost = log.reduce((n, e) => n + (e.estCostUsd as number), 0);
writeFileSync(join(outDir, `${name}.json`), JSON.stringify({ name, prompt, modelId, gameId: game!.id, versions: versions.map((v) => ({ n: v.number, label: v.label })), totalCostUsd: Number(totalCost.toFixed(4)), runs: log }, null, 2));
console.log(`[${name}] done: ${versions.length} version(s), ~$${totalCost.toFixed(3)} total, game ${game!.id}`);

// Free the box: stop the sandbox (snapshot kept for inspection).
await runSandbox().stop(game!.id, true).catch(() => null);
setAgentRuntimeForTests(null);
await db().$client.end();
process.exit(0);
