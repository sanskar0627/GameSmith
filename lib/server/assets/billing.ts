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

/**
 * Who pays for generated assets, and the spark hold around each one.
 *
 * Same rule as chat models (lib/server/ai/access.ts): the user's own enabled
 * Fal key pays (BYOK, 0 sparks); otherwise the platform Fal key and sparks;
 * otherwise generation is unavailable and Smith uses the asset library.
 *
 * Sparks follow the run pattern: hold the list price before calling Fal,
 * then charge what Fal billed and release the rest. When an agent run is
 * holding the wallet (credit runs hold up to their whole budget), the part
 * the wallet can't cover is taken from that run's hold, so a run can pay for
 * the assets it asks for. That part never returns to the run: it goes back
 * to the wallet if unused.
 */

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

/** Where a hold came from, saved on the asset so settling can return it exactly. */
export type AssetHold = {
  sparks: number;
  granted: number;
  purchased: number;
  /** Taken from the agent run's hold (already out of the wallet). */
  runGranted: number;
  runPurchased: number;
  runId: string | null;
  heldAt: string;
};

export const EMPTY_HOLD: AssetHold = { sparks: 0, granted: 0, purchased: 0, runGranted: 0, runPurchased: 0, runId: null, heldAt: "" };

/**
 * Holds `sparks` for one asset. Throws InsufficientSparksError (with what is
 * available) when the wallet plus the run's hold can't cover it.
 */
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
        // Keep what the run has already been charged (0 while running) covered.
        runSpare = Math.max(0, run.reservedGranted + run.reservedPurchased - run.sparksCharged);
        const take = Math.min(runSpare, need);
        runGranted = Math.min(run.reservedGranted, take);
        runPurchased = take - runGranted;
        need -= take;
        // Rolled back with everything else if the hold still falls short below.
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

/**
 * Charges `chargeSparks` (capped at the hold) and returns the rest to the
 * wallet. Charges come from the run's part first, then granted, then
 * purchased. Allowance held in a period that has since ended expires instead
 * of coming back (as for runs). Safe to call twice (idempotency key).
 */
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

/** Records an asset's cost in run_usage (Settings > Usage), next to token usage. */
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
