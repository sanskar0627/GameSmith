import "server-only";

import { and, eq, inArray, isNotNull } from "drizzle-orm";

import { db, type Executor } from "@/lib/db";
import { games, subscriptions } from "@/lib/db/schema";
import { reportError } from "@/lib/observability/report";
import { PaymentsNotConfiguredError, polar } from "@/lib/server/billing/polar";
import { buildStorage } from "@/lib/server/games/storage";
import { runSandbox, sandboxesConfigured } from "@/lib/server/sandbox/service";

export class AccountDeletionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AccountDeletionError";
  }
}

export const LIVE_SUBSCRIPTION_STATUSES = ["active", "trialing", "past_due", "incomplete", "unpaid"];

export type RevokeSubscription = (subscriptionId: string) => Promise<void>;

let revokeOverride: RevokeSubscription | null = null;
export function setRevokeSubscriptionForTests(revoke: RevokeSubscription | null) {
  revokeOverride = revoke;
}

function statusOf(error: unknown): number | undefined {
  const status = (error as { statusCode?: unknown; status?: unknown } | null)?.statusCode ?? (error as { status?: unknown } | null)?.status;
  return typeof status === "number" ? status : undefined;
}

function polarRevoke(): RevokeSubscription | null {
  if (revokeOverride) return revokeOverride;
  try {
    const client = polar();
    return async (id) => {
      try {
        await client.subscriptions.revoke(id);
      } catch (error) {
        const status = statusOf(error);
        if (status === 403 || status === 404) return;
        throw error;
      }
    };
  } catch (error) {
    if (error instanceof PaymentsNotConfiguredError) return null;
    throw error;
  }
}

export async function cancelSubscriptions(userId: string, database: Executor = db()): Promise<number> {
  const live = await database
    .select({ id: subscriptions.id })
    .from(subscriptions)
    .where(and(eq(subscriptions.userId, userId), inArray(subscriptions.status, LIVE_SUBSCRIPTION_STATUSES)));
  if (live.length === 0) return 0;
  const revoke = polarRevoke();
  if (!revoke) {
    console.error(`[account] ${live.length} live subscription(s) but payments are not configured: cancel them in Polar`);
    throw new AccountDeletionError("We couldn't cancel your subscription. Nothing was deleted. Try again in a minute.");
  }
  for (const sub of live) {
    try {
      await revoke(sub.id);
    } catch (error) {
      console.error(`[account] revoking a subscription failed: ${error instanceof Error ? error.name : "unknown"}`);
      void reportError(error, { source: "account", tags: { kind: "revoke-subscription", subscriptionId: sub.id } });
      throw new AccountDeletionError("We couldn't cancel your subscription. Nothing was deleted. Try again in a minute.");
    }
    await database
      .update(subscriptions)
      .set({ status: "canceled", cancelAtPeriodEnd: false, updatedAt: new Date() })
      .where(eq(subscriptions.id, sub.id));
  }
  return live.length;
}

export function gameStoragePrefixes(gameId: string): string[] {
  return [gameId, `assets/${gameId}`, `ship/${gameId}`];
}

export async function destroyGameFiles(gameId: string) {
  if (sandboxesConfigured()) await runSandbox().destroy(gameId);
  const storage = buildStorage();
  for (const prefix of gameStoragePrefixes(gameId)) await storage.deletePrefix(prefix);
}

export async function purgeGames(gameIds: string[], database: Executor = db()): Promise<{ purged: string[]; failed: string[] }> {
  const purged: string[] = [];
  const failed: string[] = [];
  if (gameIds.length === 0) return { purged, failed };
  const deleted = await database
    .select({ id: games.id })
    .from(games)
    .where(and(inArray(games.id, gameIds), isNotNull(games.deletedAt)));
  for (const { id } of deleted) {
    try {
      await destroyGameFiles(id);
      purged.push(id);
    } catch (error) {
      console.error(`[purge] removing the files of game ${id} failed: ${error instanceof Error ? error.message : "unknown"}`);
      failed.push(id);
    }
  }
  if (purged.length > 0) await database.delete(games).where(and(inArray(games.id, purged), isNotNull(games.deletedAt)));
  return { purged, failed };
}
