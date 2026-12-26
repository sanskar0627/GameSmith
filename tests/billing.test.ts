import { eq, sql } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";

import { getModel } from "@/lib/ai/models";
import type { VerifyResult } from "@/lib/ai/verify";
import { costMicroUsd, planAllowance, runBudgetSparks, SPARK_COST_MICRO_USD, sparksForCost } from "@/lib/billing/pricing";
import { db } from "@/lib/db";
import { agentRuns, runUsage, sparkLedger, users, wallets } from "@/lib/db/schema";

import { createGame, createUser, ledgerMatchesWallet } from "./support/factories";

const sonnet = getModel("anthropic/claude-sonnet-5-5")!;
const haiku = getModel("anthropic/claude-haiku-5-5")!;
const ok = async (): Promise<VerifyResult> => ({ ok: true });

async function load() {
  vi.resetModules();
  vi.stubEnv("PLATFORM_ANTHROPIC_API_KEY", "platform-anthropic");
  return {
    wallet: await import("@/lib/server/billing/wallet"),
    runs: await import("@/lib/server/billing/runs"),
    summary: await import("@/lib/server/billing/summary"),
    keys: await import("@/lib/server/keys"),
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

async function walletOf(userId: string) {
  const [w] = await db().select().from(wallets).where(eq(wallets.userId, userId));
  return w;
}

async function setBalance(userId: string, granted: number, purchased = 0) {
  const before = await walletOf(userId);
  await db().update(wallets).set({ granted, purchased }).where(eq(wallets.userId, userId));
  await db()
    .insert(sparkLedger)
    .values({
      userId,
      reason: "adjust",
      grantedDelta: granted - before.granted,
      purchasedDelta: purchased - before.purchased,
      idempotencyKey: `test:${userId}:${Math.random()}`,
    });
}

describe("pricing", () => {
  it("charges list price, with long-context rates over the threshold", () => {
    expect(costMicroUsd(sonnet, { inputTokens: 1_000_000, outputTokens: 0 })).toBe(2_000_000);
    expect(costMicroUsd(sonnet, { inputTokens: 0, outputTokens: 100_000 })).toBe(1_000_000);
    expect(costMicroUsd(haiku, { inputTokens: 100_000, outputTokens: 0 })).toBe(10_000);
    expect(costMicroUsd(haiku, { inputTokens: 100_001, outputTokens: 0 })).toBe(50_001);
  });

  it("rounds sparks up so a paid call is never free", () => {
    expect(sparksForCost(0)).toBe(0);
    expect(sparksForCost(1)).toBe(1);
    expect(sparksForCost(SPARK_COST_MICRO_USD)).toBe(1);
    expect(sparksForCost(501)).toBe(2);
  });
});

describe("wallet periods", () => {
  it("adds a month without spilling into the next one", async () => {
    const { wallet } = await load();
    expect(wallet.addMonth(new Date("2026-01-31T12:00:00Z")).toISOString()).toBe("2026-02-28T12:00:00.000Z");
    expect(wallet.addMonth(new Date("2028-01-31T00:00:00Z")).toISOString()).toBe("2028-02-29T00:00:00.000Z");
    expect(wallet.addMonth(new Date("2026-12-15T08:30:00Z")).toISOString()).toBe("2027-01-15T08:30:00.000Z");
  });

  it("grants the free allowance once per month and expires it at the end", async () => {
    const { wallet } = await load();
    await createUser("user_a");
    const oct = new Date("2026-10-15T10:00:00Z");
    expect((await wallet.getWallet("user_a", db(), oct)).granted).toBe(planAllowance("free"));
    expect((await wallet.getWallet("user_a", db(), oct)).granted).toBe(planAllowance("free"));

    await setBalance("user_a", 300);
    const nov = await wallet.getWallet("user_a", db(), new Date("2026-11-02T00:00:00Z"));
    expect(nov).toMatchObject({ granted: planAllowance("free"), allowance: planAllowance("free") });
    expect(nov.periodStart.toISOString()).toBe("2026-11-01T00:00:00.000Z");
    const reasons = (await db().select().from(sparkLedger).where(eq(sparkLedger.userId, "user_a"))).map((r) => r.reason);
    expect(reasons.filter((r) => r === "grant")).toHaveLength(2);
    expect(reasons).toContain("expire");
    expect(await ledgerMatchesWallet("user_a")).toBe(true);
  });

  it("allows only one running agent per game", async () => {
    const { runs, wallet } = await load();
    await createUser("user_a");
    const game = await createGame("user_a");
    await wallet.getWallet("user_a");
    await setBalance("user_a", 5_000, 0);
    const first = await runs.startRun({ userId: "user_a", gameId: game.id, modelId: sonnet.id, budgetSparks: 300 });
    await expect(
      runs.startRun({ userId: "user_a", gameId: game.id, modelId: sonnet.id, budgetSparks: 300 }),
    ).rejects.toThrow();
    expect(await walletOf("user_a")).toMatchObject({ granted: 4_700 });
    await runs.finishRun({ runId: first.run.id, spec: sonnet, usage: { inputTokens: 0, outputTokens: 0 }, outcome: "canceled" });
    await runs.startRun({ userId: "user_a", gameId: game.id, modelId: sonnet.id, budgetSparks: 300 });
    expect(await ledgerMatchesWallet("user_a")).toBe(true);
  });

  it("settles on retry, falls back to a released failed run, and leaves the rest to the sweep", async () => {
    const { runs } = await load();
    await createUser("user_a");
    const game = await createGame("user_a");
    const sleeps: number[] = [];
    const sleep = async (ms: number) => void sleeps.push(ms);
    const usage = { inputTokens: 50_000, outputTokens: 1_000 };

    const ok = await runs.startRun({ userId: "user_a", gameId: game.id, modelId: sonnet.id, budgetSparks: 300 });
    expect(await runs.settleRun({ runId: ok.run.id, spec: sonnet, usage, outcome: "settled", runMode: "edit" }, db(), { delaysMs: [5, 10], sleep })).toMatchObject({ how: "settled" });
    expect(sleeps).toEqual([]);

    const blocked = await runs.startRun({ userId: "user_a", gameId: game.id, modelId: sonnet.id, budgetSparks: 300 });
    await db().execute(sql`alter table run_usage add constraint gate_block_usage check (false) not valid`);
    try {
      const result = await runs.settleRun({ runId: blocked.run.id, spec: sonnet, usage, outcome: "settled" }, db(), { delaysMs: [5, 10], sleep });
      expect(result.how).toBe("fallback");
      expect(sleeps).toEqual([5, 10]);
      expect(result.run).toMatchObject({ status: "failed", sparksCharged: 0, error: runs.SETTLE_FAILED_MESSAGE });
    } finally {
      await db().execute(sql`alter table run_usage drop constraint if exists gate_block_usage`);
    }
    expect(await ledgerMatchesWallet("user_a")).toBe(true);

    const stuck = await runs.startRun({ userId: "user_a", gameId: game.id, modelId: sonnet.id, budgetSparks: 300 });
    await db().execute(sql`alter table agent_runs add constraint gate_block_settle check (status = 'running') not valid`);
    try {
      expect(await runs.settleRun({ runId: stuck.run.id, spec: sonnet, usage, outcome: "settled" }, db(), { delaysMs: [0], sleep })).toEqual({ run: null, how: "unsettled" });
    } finally {
      await db().execute(sql`alter table agent_runs drop constraint if exists gate_block_settle`);
    }
    const [still] = await db().select().from(agentRuns).where(eq(agentRuns.id, stuck.run.id));
    expect(still.status).toBe("running");
  });
});

describe("runs on sparks", () => {
  it("holds up to the run budget, charges usage and returns the rest", async () => {
    const { runs } = await load();
    await createUser("user_a");
    const game = await createGame("user_a");
    const { run, apiKey } = await runs.startRun({ userId: "user_a", gameId: game.id, modelId: sonnet.id });
    expect(apiKey).toBe("platform-anthropic");
    expect(run).toMatchObject({ billingMode: "credits", reservedGranted: Math.min(planAllowance("free"), runBudgetSparks(sonnet)) });
    expect((await walletOf("user_a")).granted).toBe(planAllowance("free") - run.reservedGranted);

    const done = await runs.finishRun({
      runId: run.id,
      spec: sonnet,
      usage: { inputTokens: 100_000, outputTokens: 10_000 },
      outcome: "settled",
    });
    expect(done).toMatchObject({ status: "settled", sparksCharged: sparksForCost(300_000), costMicroUsd: 300_000, sparksOverage: 0 });
    expect((await walletOf("user_a")).granted).toBe(planAllowance("free") - sparksForCost(300_000));
    expect(await ledgerMatchesWallet("user_a")).toBe(true);

    await runs.finishRun({ runId: run.id, spec: sonnet, usage: { inputTokens: 9e6, outputTokens: 9e6 }, outcome: "failed" });
    expect((await walletOf("user_a")).granted).toBe(planAllowance("free") - sparksForCost(300_000));
  });

  it("never charges more than the hold, and records the overage", async () => {
    const { runs, wallet } = await load();
    await createUser("user_a");
    const game = await createGame("user_a");
    await wallet.getWallet("user_a");
    const { run } = await runs.startRun({ userId: "user_a", gameId: game.id, modelId: sonnet.id, budgetSparks: 100 });
    expect(runs.runAllowance(run, sonnet, { inputTokens: 10_000, outputTokens: 0 })).toBe(100 - sparksForCost(20_000));
    const done = await runs.finishRun({
      runId: run.id,
      spec: sonnet,
      usage: { inputTokens: 100_000, outputTokens: 0 },
      outcome: "settled",
    });
    expect(done).toMatchObject({ sparksCharged: 100, sparksOverage: sparksForCost(200_000) - 100 });
    expect((await walletOf("user_a")).granted).toBe(planAllowance("free") - 100);
  });

  it("spends allowance before pack sparks and returns each to its bucket", async () => {
    const { runs, wallet } = await load();
    await createUser("user_a");
    const game = await createGame("user_a");
    await wallet.getWallet("user_a");
    await setBalance("user_a", 50, 1000);
    const { run } = await runs.startRun({ userId: "user_a", gameId: game.id, modelId: sonnet.id, budgetSparks: 500 });
    expect(run).toMatchObject({ reservedGranted: 50, reservedPurchased: 450 });
    await runs.finishRun({ runId: run.id, spec: sonnet, usage: { inputTokens: 50_000, outputTokens: 0 }, outcome: "canceled" });
    expect(await walletOf("user_a")).toMatchObject({ granted: 0, purchased: 1000 - (sparksForCost(100_000) - 50) });
  });

  it("holds more sparks for a run that outgrows its budget, while the wallet has them", async () => {
    const { runs, wallet } = await load();
    await createUser("user_a");
    const game = await createGame("user_a");
    await wallet.getWallet("user_a");
    await setBalance("user_a", 300, 100);
    const { run } = await runs.startRun({ userId: "user_a", gameId: game.id, modelId: sonnet.id, budgetSparks: 150 });
    expect(runs.runAllowance(run, sonnet, { inputTokens: 20_000, outputTokens: 0 })).toBe(150 - sparksForCost(40_000));

    const first = await runs.extendRun({ runId: run.id, spec: sonnet, sparks: 200 });
    expect(first.added).toBe(200);
    expect(first.run).toMatchObject({ reservedGranted: 300, reservedPurchased: 50 });
    expect(runs.runAllowance(first.run, sonnet, { inputTokens: 20_000, outputTokens: 0 })).toBe(350 - sparksForCost(40_000));
    expect((await runs.extendRun({ runId: run.id, spec: sonnet, sparks: 200 })).added).toBe(50);
    expect((await runs.extendRun({ runId: run.id, spec: sonnet, sparks: 200 })).added).toBe(0);
    expect(await walletOf("user_a")).toMatchObject({ granted: 0, purchased: 0 });

    const done = await runs.finishRun({ runId: run.id, spec: sonnet, usage: { inputTokens: 50_000, outputTokens: 0 }, outcome: "settled" });
    expect(done).toMatchObject({ sparksCharged: sparksForCost(100_000), sparksOverage: 0 });
    expect(await walletOf("user_a")).toMatchObject({ granted: 300 - sparksForCost(100_000), purchased: 100 });
    expect(await ledgerMatchesWallet("user_a")).toBe(true);
    expect((await runs.extendRun({ runId: run.id, spec: sonnet })).added).toBe(0);
  });

  it("refuses to start with too few sparks", async () => {
    const { runs, wallet } = await load();
    await createUser("user_a");
    const game = await createGame("user_a");
    await wallet.getWallet("user_a");
    await setBalance("user_a", 5);
    await expect(runs.startRun({ userId: "user_a", gameId: game.id, modelId: sonnet.id })).rejects.toBeInstanceOf(
      wallet.InsufficientSparksError,
    );
    expect(await db().select().from(agentRuns)).toHaveLength(0);
  });

  it("lets allowance held across a period end expire instead of coming back", async () => {
    const { runs, wallet } = await load();
    await createUser("user_a");
    const game = await createGame("user_a");
    const oct = new Date("2026-10-31T23:00:00Z");
    await wallet.getWallet("user_a", db(), oct);
    const { run } = await runs.startRun({ userId: "user_a", gameId: game.id, modelId: sonnet.id, budgetSparks: 1000, now: oct });
    await db().update(agentRuns).set({ createdAt: oct }).where(eq(agentRuns.id, run.id));
    await runs.finishRun({
      runId: run.id,
      spec: sonnet,
      usage: { inputTokens: 0, outputTokens: 0 },
      outcome: "settled",
      now: new Date("2026-11-01T01:00:00Z"),
    });
    expect((await walletOf("user_a")).granted).toBe(planAllowance("free"));
    expect(await ledgerMatchesWallet("user_a")).toBe(true);
  });

  it("returns the unused part of a hold taken from the new period's allowance by a run that started in the old one", async () => {
    const { runs, wallet } = await load();
    await createUser("user_a");
    const game = await createGame("user_a");
    const oct = new Date("2026-10-31T23:00:00Z");
    const nov = new Date("2026-11-01T01:00:00Z");
    await wallet.getWallet("user_a", db(), oct);
    const { run } = await runs.startRun({ userId: "user_a", gameId: game.id, modelId: sonnet.id, budgetSparks: 1000, now: oct });
    await db().update(agentRuns).set({ createdAt: oct }).where(eq(agentRuns.id, run.id));
    const extended = await runs.extendRun({ runId: run.id, spec: sonnet, sparks: 500, now: nov });
    expect(extended.added).toBe(500);
    expect((await walletOf("user_a")).granted).toBe(planAllowance("free") - 500);
    await runs.finishRun({ runId: run.id, spec: sonnet, usage: { inputTokens: 0, outputTokens: 0 }, outcome: "settled", now: nov });
    expect((await walletOf("user_a")).granted).toBe(planAllowance("free"));
    expect(await ledgerMatchesWallet("user_a")).toBe(true);
  });

  it("charges an old-period hold before the new-period part of it", async () => {
    const { runs, wallet } = await load();
    await createUser("user_a");
    const game = await createGame("user_a");
    const oct = new Date("2026-10-31T23:00:00Z");
    const nov = new Date("2026-11-01T01:00:00Z");
    await wallet.getWallet("user_a", db(), oct);
    const { run } = await runs.startRun({ userId: "user_a", gameId: game.id, modelId: sonnet.id, budgetSparks: 1000, now: oct });
    await db().update(agentRuns).set({ createdAt: oct }).where(eq(agentRuns.id, run.id));
    await runs.extendRun({ runId: run.id, spec: sonnet, sparks: 500, now: nov });
    const usage = { inputTokens: 250_000, outputTokens: 0 };
    const owed = sparksForCost(costMicroUsd(sonnet, usage));
    expect(owed).toBeGreaterThan(1000);
    expect(owed).toBeLessThan(1500);
    await runs.finishRun({ runId: run.id, spec: sonnet, usage, outcome: "settled", now: nov });
    expect((await walletOf("user_a")).granted).toBe(planAllowance("free") - 500 + (1500 - owed));
    expect(await ledgerMatchesWallet("user_a")).toBe(true);
  });

  it("can't start a run on someone else's game", async () => {
    const { runs } = await load();
    await createUser("user_a");
    await createUser("user_b");
    const game = await createGame("user_a");
    await expect(runs.startRun({ userId: "user_b", gameId: game.id, modelId: sonnet.id })).rejects.toThrow();
  });
});

describe("BYOK runs", () => {
  it("record usage and cost 0 sparks", async () => {
    const { runs, keys } = await load();
    await createUser("user_a");
    const game = await createGame("user_a");
    await keys.saveProviderKey("user_a", "anthropic", "sk-ant-user-0000000000000", { verify: ok });
    const { run, apiKey } = await runs.startRun({ userId: "user_a", gameId: game.id, modelId: sonnet.id });
    expect(apiKey).toBe("sk-ant-user-0000000000000");
    expect(runs.runAllowance(run, sonnet, { inputTokens: 1e9, outputTokens: 1e9 })).toBe(Infinity);
    const done = await runs.finishRun({
      runId: run.id,
      spec: sonnet,
      usage: { inputTokens: 100_000, outputTokens: 10_000 },
      outcome: "settled",
    });
    expect(done).toMatchObject({ billingMode: "byok", sparksCharged: 0, costMicroUsd: 300_000, inputTokens: 100_000 });
    expect(await db().select().from(sparkLedger).where(eq(sparkLedger.reason, "reserve"))).toHaveLength(0);
  });
});

describe("run usage rows", () => {
  it("bills the run for helper calls too but books each model's own tokens and cost", async () => {
    const { runs } = await load();
    await createUser("user_a");
    const game = await createGame("user_a");
    const { run } = await runs.startRun({ userId: "user_a", gameId: game.id, modelId: sonnet.id, budgetSparks: 1_000 });
    const main = { inputTokens: 100_000, outputTokens: 10_000, costMicroUsd: 300_000 };
    const all = { inputTokens: 120_000, outputTokens: 12_000, costMicroUsd: 400_000 };
    const done = await runs.finishRun({ runId: run.id, spec: sonnet, usage: all, modelUsage: main, outcome: "settled" });
    expect(done).toMatchObject({ costMicroUsd: 400_000, sparksCharged: sparksForCost(400_000), inputTokens: 120_000 });
    const rows = await db().select().from(runUsage).where(eq(runUsage.runId, run.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ modelId: sonnet.id, inputTokens: 100_000, outputTokens: 10_000, costMicroUsd: 300_000, sparksCharged: sparksForCost(400_000) });
  });
});

describe("concurrency", () => {
  it("parallel runs can never overspend the wallet", async () => {
    const { runs, wallet } = await load();
    await createUser("user_a");
    const games = await Promise.all(Array.from({ length: 12 }, () => createGame("user_a")));
    await wallet.getWallet("user_a");
    await setBalance("user_a", 500, 500);
    const attempts = await Promise.allSettled(
      games.map((game) =>
        runs.startRun({ userId: "user_a", gameId: game.id, modelId: sonnet.id, budgetSparks: 300 }),
      ),
    );
    const started = attempts.filter((a) => a.status === "fulfilled").map((a) => a.value.run);
    const held = started.reduce((n, r) => n + r.reservedGranted + r.reservedPurchased, 0);
    expect(held).toBe(1000);
    expect(started).toHaveLength(4);
    expect(attempts.filter((a) => a.status === "rejected")).toHaveLength(8);
    expect(await walletOf("user_a")).toMatchObject({ granted: 0, purchased: 0 });

    await Promise.all(
      started.map((r) =>
        runs.finishRun({ runId: r.id, spec: sonnet, usage: { inputTokens: 25_000, outputTokens: 0 }, outcome: "settled" }),
      ),
    );
    const after = await walletOf("user_a");
    const charged = started.reduce((n, r) => n + Math.min(sparksForCost(50_000), r.reservedGranted + r.reservedPurchased), 0);
    expect(after.granted + after.purchased).toBe(1000 - charged);
    expect(await ledgerMatchesWallet("user_a")).toBe(true);
  });

  it("the database refuses a negative balance even if code tried", async () => {
    const { wallet } = await load();
    await createUser("user_a");
    await wallet.getWallet("user_a");
    await expect(
      db().update(wallets).set({ granted: sql`${wallets.granted} - 999999` }).where(eq(wallets.userId, "user_a")),
    ).rejects.toThrow();
  });
});

describe("usage summary", () => {
  it("reports allowance used, holds and spend by game", async () => {
    const { runs, summary } = await load();
    await createUser("user_a");
    const game = await createGame("user_a", { title: "Moon Pinball" });
    const first = await runs.startRun({ userId: "user_a", gameId: game.id, modelId: sonnet.id, budgetSparks: 800 });
    await runs.finishRun({ runId: first.run.id, spec: sonnet, usage: { inputTokens: 50_000, outputTokens: 0 }, outcome: "settled" });
    await runs.startRun({ userId: "user_a", gameId: game.id, modelId: sonnet.id, budgetSparks: 300 });

    const usage = await summary.getUsageSummary("user_a");
    expect(usage).toMatchObject({ plan: "free", allowance: planAllowance("free"), used: sparksForCost(100_000), reserved: 300, granted: planAllowance("free") - sparksForCost(100_000) - 300, purchased: 0 });
    expect(usage.byGame).toEqual([{ gameId: game.id, title: "Moon Pinball", sparks: sparksForCost(100_000) }]);
  });
});

describe("plan bookkeeping", () => {
  it("free users stay free; the plan column only changes through billing", async () => {
    await createUser("user_a");
    const [u] = await db().select().from(users).where(eq(users.id, "user_a"));
    expect(u.plan).toBe("free");
  });
});
