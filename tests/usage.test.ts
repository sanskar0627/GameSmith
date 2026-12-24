import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";

import { getModel } from "@/lib/ai/models";
import type { VerifyResult } from "@/lib/ai/verify";
import { sparksForCost, type TokenUsage } from "@/lib/billing/pricing";
import { db } from "@/lib/db";
import { agentRuns, games, providerKeys, runUsage } from "@/lib/db/schema";

import { createGame, createUser, ledgerMatchesWallet } from "./support/factories";

const sonnet = getModel("anthropic/claude-sonnet-5-6")!;
const haiku = getModel("anthropic/claude-haiku-5-5")!;
const ok = async (): Promise<VerifyResult> => ({ ok: true });

async function load() {
  vi.resetModules();
  vi.stubEnv("PLATFORM_ANTHROPIC_API_KEY", "platform-anthropic");
  return {
    runs: await import("@/lib/server/billing/runs"),
    usage: await import("@/lib/server/billing/usage"),
    keys: await import("@/lib/server/keys"),
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

const used = (fields: Partial<TokenUsage> = {}): TokenUsage => ({
  inputTokens: 120_000,
  outputTokens: 8_000,
  cacheReadTokens: 80_000,
  cacheWriteTokens: 10_000,
  reasoningTokens: 1_000,
  ...fields,
});

describe("run usage recording", () => {
  it("records a sparks run in the same settlement, matching what was charged", async () => {
    const { runs } = await load();
    await createUser("user_a");
    const game = await createGame("user_a");
    const { run } = await runs.startRun({ userId: "user_a", gameId: game.id, modelId: sonnet.id });
    await db().update(agentRuns).set({ steps: 6 }).where(eq(agentRuns.id, run.id));

    const done = await runs.finishRun({ runId: run.id, spec: sonnet, usage: used(), outcome: "settled" });
    const [row] = await db().select().from(runUsage).where(eq(runUsage.runId, run.id));
    expect(row).toMatchObject({
      userId: "user_a",
      gameId: game.id,
      provider: "anthropic",
      modelId: sonnet.id,
      paidWith: "credits",
      outcome: "settled",
      inputTokens: 120_000,
      outputTokens: 8_000,
      cacheReadTokens: 80_000,
      cacheWriteTokens: 10_000,
      reasoningTokens: 1_000,
      steps: 6,
      sparksCharged: done.sparksCharged,
      costMicroUsd: done.costMicroUsd,
    });
    // Cache-aware: 30K plain + 80K cached + 10K written + 8K out on Sonnet.
    expect(done.costMicroUsd).toBe(60_000 + 8_000 + 25_000 + 80_000);
    expect(done.sparksCharged).toBe(sparksForCost(done.costMicroUsd));
    expect(await ledgerMatchesWallet("user_a")).toBe(true);
  });

  it("records BYOK runs at 0 sparks with OpenRouter's reported cost, and only once", async () => {
    const { runs, keys } = await load();
    await createUser("user_a");
    const game = await createGame("user_a");
    await keys.saveProviderKey("user_a", "anthropic", "test-user-anthropic-key-0000", { verify: ok });
    const { run } = await runs.startRun({ userId: "user_a", gameId: game.id, modelId: sonnet.id });
    expect(run.billingMode).toBe("byok");
    const usage = used({ reportedCostMicroUsd: 99_000 });
    await runs.finishRun({ runId: run.id, spec: sonnet, usage, outcome: "settled" });
    await runs.finishRun({ runId: run.id, spec: sonnet, usage, outcome: "settled" });
    const rows = await db().select().from(runUsage).where(eq(runUsage.runId, run.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ paidWith: "byok", sparksCharged: 0, reportedCostMicroUsd: 99_000 });
  });

  it("adds a second model used in the same run as its own row, and accumulates repeats", async () => {
    const { runs, usage } = await load();
    await createUser("user_a");
    const game = await createGame("user_a");
    const { run } = await runs.startRun({ userId: "user_a", gameId: game.id, modelId: sonnet.id });
    const helper = {
      runId: run.id,
      userId: "user_a",
      gameId: game.id,
      provider: "anthropic" as const,
      modelId: haiku.id,
      paidWith: "credits" as const,
      outcome: "settled" as const,
      usage: { inputTokens: 1_000, outputTokens: 100 },
      costMicroUsd: 150,
      sparksCharged: 0,
    };
    await usage.recordRunUsage(helper);
    await usage.recordRunUsage(helper);
    await runs.finishRun({ runId: run.id, spec: sonnet, usage: used(), outcome: "settled" });
    const rows = await db().select().from(runUsage).where(eq(runUsage.runId, run.id));
    expect(rows.map((r) => r.modelId).sort()).toEqual([haiku.id, sonnet.id].sort());
    expect(rows.find((r) => r.modelId === haiku.id)).toMatchObject({ inputTokens: 2_000, costMicroUsd: 300 });
  });

  it("switches off a BYOK key the provider rejected, so the next run falls back to sparks", async () => {
    const { runs, keys } = await load();
    await createUser("user_a");
    const game = await createGame("user_a");
    await keys.saveProviderKey("user_a", "anthropic", "test-user-anthropic-key-0000", { verify: ok });
    const { run } = await runs.startRun({ userId: "user_a", gameId: game.id, modelId: sonnet.id });
    await runs.finishRun({
      runId: run.id,
      spec: sonnet,
      usage: { inputTokens: 0, outputTokens: 0 },
      outcome: "failed",
      error: "rejected",
      errorCode: "invalid-key",
    });
    const [key] = await db().select().from(providerKeys).where(eq(providerKeys.userId, "user_a"));
    expect(key.status).toBe("invalid");
    const [row] = await db().select().from(runUsage).where(eq(runUsage.runId, run.id));
    expect(row.errorCode).toBe("invalid-key");
    const next = await runs.startRun({ userId: "user_a", gameId: game.id, modelId: sonnet.id });
    expect(next.run.billingMode).toBe("credits");
  });

  it("keeps a key the user replaced while the failing run was going", async () => {
    const { runs, keys } = await load();
    await createUser("user_a");
    const game = await createGame("user_a");
    await keys.saveProviderKey("user_a", "anthropic", "test-user-anthropic-key-0000", { verify: ok });
    const { run } = await runs.startRun({ userId: "user_a", gameId: game.id, modelId: sonnet.id });
    await new Promise((r) => setTimeout(r, 5));
    await keys.saveProviderKey("user_a", "anthropic", "test-user-anthropic-key-1111", { verify: ok });
    await runs.finishRun({ runId: run.id, spec: sonnet, usage: used(), outcome: "failed", errorCode: "invalid-key" });
    const [key] = await db().select().from(providerKeys).where(eq(providerKeys.userId, "user_a"));
    expect(key.status).toBe("valid");
  });

  it("survives the game being deleted (spending history), and goes with the user", async () => {
    const { runs } = await load();
    await createUser("user_a");
    const game = await createGame("user_a");
    const { run } = await runs.startRun({ userId: "user_a", gameId: game.id, modelId: sonnet.id });
    await runs.finishRun({ runId: run.id, spec: sonnet, usage: used(), outcome: "settled" });
    await db().delete(games).where(eq(games.id, game.id));
    const [row] = await db().select().from(runUsage).where(eq(runUsage.userId, "user_a"));
    expect(row.gameId).toBeNull();
    expect(row.runId).toBeNull(); // agent_runs cascade with the game
  });
});

describe("usage report", () => {
  async function seed() {
    const { usage } = await load();
    await createUser("user_a");
    await createUser("user_b");
    const g1 = await createGame("user_a", { title: "Moon Golf" });
    const g2 = await createGame("user_a", { title: "Neon Drift" });
    const gb = await createGame("user_b", { title: "Not yours" });
    const now = new Date("2026-12-24T12:00:00Z");
    const row = (fields: Partial<typeof runUsage.$inferInsert>) => ({
      userId: "user_a",
      gameId: g1.id,
      provider: "anthropic" as const,
      modelId: sonnet.id,
      paidWith: "byok" as const,
      outcome: "settled" as const,
      inputTokens: 100_000,
      outputTokens: 5_000,
      cacheReadTokens: 50_000,
      costMicroUsd: 200_000,
      createdAt: now,
      ...fields,
    });
    await db().insert(runUsage).values([
      row({}),
      row({ reportedCostMicroUsd: 150_000, provider: "openrouter", modelId: "openrouter/qwen/qwen3.8-max" }),
      row({ gameId: g2.id, paidWith: "credits", sparksCharged: 400, modelId: haiku.id, createdAt: new Date("2026-12-23T23:59:00Z") }),
      row({ outcome: "failed", inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, costMicroUsd: 0, errorCode: "rate-limit" }),
      // Outside the 7 day window, and another user's run: both excluded.
      row({ createdAt: new Date("2026-12-10T10:00:00Z") }),
      row({ userId: "user_b", gameId: gb.id }),
    ]);
    return { usage, now, g1, g2 };
  }

  it("totals BYOK spend (provider-reported first) separately from sparks", async () => {
    const { usage, now } = await seed();
    const report = await usage.getUsageReport("user_a", 7, db(), now);
    expect(report.totals).toMatchObject({
      byokCostMicroUsd: 200_000 + 150_000 + 0,
      sparks: 400,
      sparksCostMicroUsd: 200_000,
      inputTokens: 300_000,
      outputTokens: 15_000,
      cacheReadTokens: 150_000,
    });
  });

  it("fills every day in range, in UTC", async () => {
    const { usage, now } = await seed();
    const report = await usage.getUsageReport("user_a", 7, db(), now);
    expect(report.byDay).toHaveLength(7);
    expect(report.byDay[0].date).toBe("2026-12-18");
    expect(report.byDay.at(-1)).toMatchObject({ date: "2026-12-24", byokCostMicroUsd: 350_000, sparks: 0 });
    expect(report.byDay.at(-2)).toMatchObject({ date: "2026-12-23", sparks: 400 });
    expect(report.byDay.slice(0, 5).every((d) => d.runs === 0)).toBe(true);
  });

  it("groups by model (with custom labels) and by game", async () => {
    const { usage, now, g1, g2 } = await seed();
    const report = await usage.getUsageReport("user_a", 7, db(), now);
    expect(report.byModel.map((m) => m.label).sort()).toEqual(["Claude Haiku 5.5", "Claude Sonnet 5.6", "qwen/qwen3.8-max"]);
    const games = new Map(report.byGame.map((g) => [g.gameId, g]));
    expect(games.get(g1.id)).toMatchObject({ title: "Moon Golf", byokCostMicroUsd: 350_000 });
    expect(games.get(g2.id)).toMatchObject({ title: "Neon Drift", sparks: 400 });
    expect(report.byGame.some((g) => g.title === "Not yours")).toBe(false);
  });

  it("uses measured run sizes per run kind once there are enough runs, defaults before", async () => {
    const { usage } = await load();
    await createUser("user_a");
    usage.resetRunProfileCache();
    const before = await usage.typicalRunProfiles();
    expect(before.scratch.basis).toBe("default");
    expect(before.edit.basis).toBe("default");
    const rows = (runMode: "scratch" | "edit" | null, count: number, scale: number) =>
      Array.from({ length: count }, (_, i) => ({
        userId: "user_a",
        provider: "anthropic" as const,
        modelId: sonnet.id,
        paidWith: "byok" as const,
        outcome: "settled" as const,
        inputTokens: (i + 1) * scale,
        outputTokens: (i + 1) * (scale / 10),
        cacheReadTokens: (i + 1) * (scale / 2),
        runMode,
      }));
    await db()
      .insert(runUsage)
      .values([...rows("scratch", 25, 100_000), ...rows("edit", 25, 10_000), ...rows(null, 40, 1_000), ...rows("edit", 0, 1)]);
    usage.resetRunProfileCache();
    const profiles = await usage.typicalRunProfiles();
    expect(profiles.scratch.basis).toBe("history");
    expect(profiles.scratch.low.inputTokens).toBe(700_000);
    expect(profiles.scratch.high.inputTokens).toBe(2_260_000);
    expect(profiles.scratch.low.cacheReadTokens).toBe(350_000);
    expect(profiles.edit.basis).toBe("history");
    expect(profiles.edit.low.inputTokens).toBe(70_000);
    expect(profiles.template.basis).toBe("default");
  });
});
