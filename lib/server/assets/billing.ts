import "server-only";

import { and, eq } from "drizzle-orm";

import { ASSET_SPECS, type AssetKind } from "@/lib/assets/catalog";
import { sparksForCost } from "@/lib/billing/pricing";
import { db, type Executor } from "@/lib/db";
import { agentRuns } from "@/lib/db/schema";
import { platformKey } from "@/lib/server/ai/access";
import { recordRunUsage } from "@/lib/server/billing/usage";
import { applyLedger, InsufficientSparksError, lockWallet, runInTransaction } from "@/lib/server/billing/wallet";
import { readProviderKey } from "@/lib/server/keys";

export type AssetPayer =
  | { mode: "byok"; key: string }
  | { mode: "credits"; key: string }
  | { mode: "unavailable" };

export async function resolveAssetPayer(userId: string, database: Executor = db()): Promise<AssetPayer> {
  const own = await readProviderKey(userId, "fal", database);
  if (own) return { mode: "byok", key: own };
  const platform = platformKey("fal");
  if (platform) return { mode: "credits", key: platform };
  return { mode: "unavailable" };
}

export type AssetHold = {
  sparks: number;
  granted: number;
  purchased: number;
  runGranted: number;
  runPurchased: number;
  runId: string | null;
  heldAt: string;
};

export const EMPTY_HOLD: AssetHold = { sparks: 0, granted: 0, purchased: 0, runGranted: 0, runPurchased: 0, runId: null, heldAt: "" };

export async function holdAssetSparks(
  input: { userId: string; assetId: string; sparks: number; runId?: string | null; now?: Date },
  database: Executor = db(),
): Promise<AssetHold> {
  const now = input.now ?? new Date();
  if (input.sparks <= 0) return { ...EMPTY_HOLD, heldAt: now.toISOString() };
  return runInTransaction(database, async (tx) => {
    const wallet = await lockWallet(tx, input.userId, now);
    let need = input.sparks;
    const granted = Math.min(wallet.granted, need);
    need -= granted;
    const purchased = Math.min(wallet.purchased, need);
    need -= purchased;

    let runGranted = 0;
    let runPurchased = 0;
    let runSpare = 0;
    if (need > 0 && input.runId) {
      const [run] = await tx
        .select()
        .from(agentRuns)
        .where(and(eq(agentRuns.id, input.runId), eq(agentRuns.userId, input.userId)))
        .for("update")
        .limit(1);
      if (run && run.status === "running" && run.billingMode === "credits") {
        runSpare = Math.max(0, run.reservedGranted + run.reservedPurchased - Math.max(run.sparksCharged, sparksForCost(run.costMicroUsd)));
        const take = Math.min(runSpare, need);
        runGranted = Math.min(run.reservedGranted, take);
        runPurchased = take - runGranted;
        need -= take;
        if (take > 0) {
          await tx
            .update(agentRuns)
            .set({ reservedGranted: run.reservedGranted - runGranted, reservedPurchased: run.reservedPurchased - runPurchased })
            .where(eq(agentRuns.id, run.id));
        }
      }
    }
    if (need > 0) throw new InsufficientSparksError(wallet.granted + wallet.purchased + runSpare);

    await applyLedger(tx, {
      userId: input.userId,
      reason: "reserve",
      granted: -granted,
      purchased: -purchased,
      key: `asset:${input.assetId}:reserve`,
      runId: input.runId ?? undefined,
      note: runGranted + runPurchased > 0 ? `asset hold, ${runGranted + runPurchased} from run hold` : "asset hold",
    });
    return { sparks: input.sparks, granted, purchased, runGranted, runPurchased, runId: input.runId ?? null, heldAt: now.toISOString() };
  });
}

export async function settleAssetSparks(
  input: { userId: string; assetId: string; hold: AssetHold; chargeSparks: number; now?: Date },
  database: Executor = db(),
): Promise<number> {
  const { hold } = input;
  if (hold.sparks <= 0) return 0;
  const charge = Math.max(0, Math.min(input.chargeSparks, hold.sparks));
  return runInTransaction(database, async (tx) => {
    const wallet = await lockWallet(tx, input.userId, input.now);
    let left = charge;
    const take = (amount: number) => {
      const used = Math.min(amount, left);
      left -= used;
      return amount - used;
    };
    const backRunGranted = take(hold.runGranted);
    const backRunPurchased = take(hold.runPurchased);
    const backGranted = take(hold.granted);
    const backPurchased = take(hold.purchased);
    let grantedBack = backRunGranted + backGranted;
    if (hold.heldAt && new Date(hold.heldAt) < wallet.periodStart) grantedBack = 0;
    await applyLedger(tx, {
      userId: input.userId,
      reason: "release",
      granted: grantedBack,
      purchased: backRunPurchased + backPurchased,
      key: `asset:${input.assetId}:release`,
      runId: hold.runId ?? undefined,
      note: `asset charged ${charge}`,
    });
    return charge;
  });
}

export async function recordAssetUsage(
  input: {
    userId: string;
    gameId: string;
    runId: string | null;
    kind: AssetKind;
    paidWith: "byok" | "credits";
    outcome: "settled" | "failed";
    units: number;
    costMicroUsd: number;
    sparksCharged: number;
  },
  database: Executor = db(),
): Promise<void> {
  const spec = ASSET_SPECS[input.kind];
  await recordRunUsage(
    {
      runId: input.runId,
      userId: input.userId,
      gameId: input.gameId,
      provider: "fal",
      modelId: `fal/${spec.endpoint}`,
      paidWith: input.paidWith,
      outcome: input.outcome,
      usage: { inputTokens: 0, outputTokens: 0 },
      costMicroUsd: input.costMicroUsd,
      sparksCharged: input.sparksCharged,
      units: input.units,
      unit: spec.unit,
    },
    database,
  );
}

export { sparksForCost };
