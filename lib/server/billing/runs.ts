import "server-only";

import { and, eq, isNull, sql } from "drizzle-orm";

import type { RunKind } from "@/lib/ai/cost";
import type { ProviderErrorCode } from "@/lib/ai/errors";
import type { ModelSpec } from "@/lib/ai/models";
import { costMicroUsd, MIN_RUN_SPARKS, runBudgetSparks, sparksForCost, type TokenUsage } from "@/lib/billing/pricing";
import { db, type Executor, type Transaction } from "@/lib/db";
import { agentRuns, games, sparkLedger, type AgentRun } from "@/lib/db/schema";
import { reportError } from "@/lib/observability/report";
import { resolveRunCredentials } from "@/lib/server/ai/access";
import { GameNotFoundError, requireGameAccessFor } from "@/lib/server/games/access";
import { lockGameRowBriefly } from "@/lib/server/games/lock";
import { markKeyRejected } from "@/lib/server/keys";

import { recordRunUsage } from "./usage";
import { applyLedger, InsufficientSparksError, lockWallet, runInTransaction } from "./wallet";

export class ModelUnavailableError extends Error {
  constructor(public readonly reason: "needs-key" | "platform-unavailable" | "unknown-model") {
    super("Model unavailable");
    this.name = "ModelUnavailableError";
  }
}

export type StartedRun = { run: AgentRun; apiKey: string; spec: ModelSpec };

export async function startRun(
  input: { userId: string; gameId: string; modelId: string; budgetSparks?: number; now?: Date },
  database: Executor = db(),
): Promise<StartedRun> {
  await requireGameAccessFor(input.gameId, input.userId, "write", database);
  const creds = await resolveRunCredentials(input.userId, input.modelId, database);
  if (creds.mode === "unknown-model") throw new ModelUnavailableError("unknown-model");
  if (creds.mode === "locked") throw new ModelUnavailableError(creds.reason);
  const { spec } = creds;

  if (creds.mode === "byok") {
    const run = await runInTransaction(database, async (tx) => {
      await lockLiveGame(tx, input.gameId, input.userId);
      const [created] = await tx
        .insert(agentRuns)
        .values({
          gameId: input.gameId,
          userId: input.userId,
          modelId: spec.id,
          provider: spec.provider,
          billingMode: "byok",
        })
        .returning();
      return created;
    });
    return { run, apiKey: creds.apiKey, spec };
  }

  const run = await runInTransaction(database, async (tx) => {
    await lockLiveGame(tx, input.gameId, input.userId);
    const wallet = await lockWallet(tx, input.userId, input.now);
    const available = wallet.granted + wallet.purchased;
    const budget = input.budgetSparks ?? runBudgetSparks(spec);
    const hold = Math.min(available, budget);
    if (hold < MIN_RUN_SPARKS) throw new InsufficientSparksError(available);

    const fromGranted = Math.min(wallet.granted, hold);
    const fromPurchased = hold - fromGranted;
    const [created] = await tx
      .insert(agentRuns)
      .values({
        gameId: input.gameId,
        userId: input.userId,
        modelId: spec.id,
        provider: spec.provider,
        billingMode: "credits",
        reservedGranted: fromGranted,
        reservedPurchased: fromPurchased,
      })
      .returning();
    await applyLedger(tx, {
      userId: input.userId,
      reason: "reserve",
      granted: -fromGranted,
      purchased: -fromPurchased,
      key: `run:${created.id}:reserve`,
      runId: created.id,
      note: holdPeriodNote(wallet.periodStart),
    });
    return created;
  });
  return { run, apiKey: creds.apiKey, spec };
}

async function lockLiveGame(tx: Transaction, gameId: string, userId: string) {
  const [game] = await lockGameRowBriefly(tx, () =>
    tx
      .select({ id: games.id })
      .from(games)
      .where(and(eq(games.id, gameId), eq(games.ownerId, userId), isNull(games.deletedAt)))
      .for("update"),
  );
  if (!game) throw new GameNotFoundError();
}

export async function extendRun(
  input: { runId: string; spec: ModelSpec; sparks?: number; now?: Date },
  database: Executor = db(),
): Promise<{ run: AgentRun; added: number }> {
  return runInTransaction(database, async (tx) => {
    const [current] = await tx.select().from(agentRuns).where(eq(agentRuns.id, input.runId)).for("update").limit(1);
    if (!current) throw new Error("Run not found");
    if (current.status !== "running" || current.billingMode !== "credits") return { run: current, added: 0 };
    const wallet = await lockWallet(tx, current.userId, input.now);
    const add = Math.min(wallet.granted + wallet.purchased, Math.max(MIN_RUN_SPARKS, input.sparks ?? runBudgetSparks(input.spec)));
    if (add < 1) return { run: current, added: 0 };
    const fromGranted = Math.min(wallet.granted, add);
    const fromPurchased = add - fromGranted;
    const held = current.reservedGranted + current.reservedPurchased;
    const [updated] = await tx
      .update(agentRuns)
      .set({ reservedGranted: current.reservedGranted + fromGranted, reservedPurchased: current.reservedPurchased + fromPurchased })
      .where(eq(agentRuns.id, current.id))
      .returning();
    await applyLedger(tx, {
      userId: current.userId,
      reason: "reserve",
      granted: -fromGranted,
      purchased: -fromPurchased,
      key: `run:${current.id}:reserve:${held}`,
      runId: current.id,
      note: holdPeriodNote(wallet.periodStart),
    });
    return { run: updated!, added: add };
  });
}

function holdPeriodNote(periodStart: Date): string {
  return `hold in period ${periodStart.toISOString()}`;
}

async function grantedHeldSince(tx: Transaction, runId: string, periodStart: Date): Promise<number> {
  const [row] = await tx
    .select({ total: sql<number>`coalesce(-sum(${sparkLedger.grantedDelta}), 0)::int` })
    .from(sparkLedger)
    .where(and(eq(sparkLedger.runId, runId), eq(sparkLedger.reason, "reserve"), eq(sparkLedger.note, holdPeriodNote(periodStart))));
  return row?.total ?? 0;
}

export function runAllowance(run: AgentRun, spec: ModelSpec, usageSoFar: TokenUsage): number {
  if (run.billingMode === "byok") return Number.POSITIVE_INFINITY;
  const held = run.reservedGranted + run.reservedPurchased;
  return Math.max(0, held - sparksForCost(costMicroUsd(spec, usageSoFar)));
}

export type FinishRunInput = {
  runId: string;
  spec: ModelSpec;
  usage: TokenUsage;
  modelUsage?: TokenUsage;
  outcome: "settled" | "failed" | "canceled";
  error?: string;
  errorCode?: ProviderErrorCode | null;
  runMode?: RunKind | null;
  recordUsage?: boolean;
  now?: Date;
};

export async function finishRun(
  input: FinishRunInput,
  database: Executor = db(),
): Promise<AgentRun> {
  return runInTransaction(database, async (tx) => {
    const [current] = await tx.select().from(agentRuns).where(eq(agentRuns.id, input.runId)).for("update").limit(1);
    if (!current) throw new Error("Run not found");
    if (current.status !== "running") return current;

    const cost = costMicroUsd(input.spec, input.usage);
    const modelUsage = input.modelUsage ?? input.usage;
    const modelCost = input.modelUsage ? costMicroUsd(input.spec, input.modelUsage) : cost;
    const fields = {
      status: input.outcome,
      inputTokens: Math.max(0, Math.floor(input.usage.inputTokens)),
      outputTokens: Math.max(0, Math.floor(input.usage.outputTokens)),
      costMicroUsd: cost,
      error: input.error?.slice(0, 2000) ?? null,
      settledAt: input.now ?? new Date(),
    };

    const usage = (sparksCharged: number) =>
      recordRunUsage(
        {
          runId: current.id,
          userId: current.userId,
          gameId: current.gameId,
          provider: input.spec.provider,
          modelId: input.spec.id,
          paidWith: current.billingMode,
          outcome: input.outcome,
          usage: modelUsage,
          costMicroUsd: modelCost,
          sparksCharged,
          steps: current.steps,
          errorCode: input.errorCode,
          runMode: input.runMode ?? null,
        },
        tx,
      );

    if (current.billingMode === "byok") {
      const [done] = await tx.update(agentRuns).set(fields).where(eq(agentRuns.id, current.id)).returning();
      if (input.recordUsage !== false) await usage(0);
      if (input.errorCode === "invalid-key") await markKeyRejected(current.userId, current.provider, current.createdAt, tx);
      return done;
    }

    const wallet = await lockWallet(tx, current.userId, input.now);
    const held = current.reservedGranted + current.reservedPurchased;
    const owed = sparksForCost(cost);
    const charge = Math.min(owed, held);
    const chargedGranted = Math.min(current.reservedGranted, charge);
    const chargedPurchased = charge - chargedGranted;
    const heldThisPeriod =
      current.createdAt < wallet.periodStart ? await grantedHeldSince(tx, current.id, wallet.periodStart) : current.reservedGranted;
    const releaseGranted = Math.max(0, Math.min(current.reservedGranted - chargedGranted, heldThisPeriod));
    const releasePurchased = current.reservedPurchased - chargedPurchased;

    const [done] = await tx
      .update(agentRuns)
      .set({ ...fields, sparksCharged: charge, sparksOverage: owed - charge })
      .where(eq(agentRuns.id, current.id))
      .returning();
    await applyLedger(tx, {
      userId: current.userId,
      reason: "release",
      granted: releaseGranted,
      purchased: releasePurchased,
      key: `run:${current.id}:release`,
      runId: current.id,
      note: `charged ${charge}`,
    });
    if (input.recordUsage !== false) await usage(charge);
    return done;
  });
}

export const SETTLE_RETRY_DELAYS_MS = [250, 1_000, 3_000];
export const SETTLE_FAILED_MESSAGE = "GameSmith couldn't record how this run ended, so it was stopped. Your files are safe and you weren't charged for it.";

export type SettleResult = { run: AgentRun | null; how: "settled" | "fallback" | "unsettled" };

const sleepFor = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function settleRun(
  input: FinishRunInput,
  database: Executor = db(),
  options: { delaysMs?: readonly number[]; sleep?: (ms: number) => Promise<void> } = {},
): Promise<SettleResult> {
  const delays = options.delaysMs ?? SETTLE_RETRY_DELAYS_MS;
  const sleep = options.sleep ?? sleepFor;
  for (let attempt = 0; attempt <= delays.length; attempt++) {
    try {
      return { run: await finishRun(input, database), how: "settled" };
    } catch (error) {
      console.error(`[billing] settling run ${input.runId} failed (attempt ${attempt + 1})`, error instanceof Error ? error.message : error);
      if (attempt < delays.length) await sleep(delays[attempt]!);
    }
  }
  try {
    const run = await finishRun(
      { ...input, outcome: "failed", error: SETTLE_FAILED_MESSAGE, errorCode: null, usage: { inputTokens: 0, outputTokens: 0 }, modelUsage: undefined, recordUsage: false },
      database,
    );
    return { run, how: "fallback" };
  } catch (error) {
    console.error(`[billing] run ${input.runId} left for the stale-run sweep`, error instanceof Error ? error.message : error);
    void reportError(error, { source: "billing", tags: { kind: "settle", runId: input.runId } });
    return { run: null, how: "unsettled" };
  }
}
