import "server-only";

import { and, eq, inArray, isNotNull, lt, or } from "drizzle-orm";

import { db, type Database } from "@/lib/db";
import { games, subscriptions, users } from "@/lib/db/schema";
import { reportError } from "@/lib/observability/report";
import { cancelSubscriptions, LIVE_SUBSCRIPTION_STATUSES, purgeGames } from "@/lib/server/account-cleanup";

export const GAME_RETENTION_DAYS = 30;
const BATCH = 25;

export type HousekeepingReport = { purgedGames: number; canceledSubscriptions: number };

export async function purgeDeletedGames(database: Database = db(), now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - GAME_RETENTION_DAYS * 24 * 3600_000);
  const due = await database
    .select({ id: games.id })
    .from(games)
    .innerJoin(users, eq(users.id, games.ownerId))
    .where(and(isNotNull(games.deletedAt), or(lt(games.deletedAt, cutoff), isNotNull(users.deletedAt))))
    .orderBy(games.deletedAt)
    .limit(BATCH);
  if (due.length === 0) return 0;
  const { purged } = await purgeGames(
    due.map((g) => g.id),
    database,
  );
  return purged.length;
}

export async function cancelDeletedUsersSubscriptions(database: Database = db()): Promise<number> {
  const rows = await database
    .selectDistinct({ userId: subscriptions.userId })
    .from(subscriptions)
    .innerJoin(users, eq(users.id, subscriptions.userId))
    .where(and(isNotNull(users.deletedAt), inArray(subscriptions.status, LIVE_SUBSCRIPTION_STATUSES)))
    .limit(BATCH);
  let canceled = 0;
  for (const { userId } of rows) {
    try {
      canceled += await cancelSubscriptions(userId, database);
    } catch (error) {
      console.error(`[housekeeping] canceling a deleted account's subscriptions failed: ${error instanceof Error ? error.message : "unknown"}`);
      void reportError(error, { source: "housekeeping", tags: { step: "subscriptions", userId } });
    }
  }
  return canceled;
}

export async function runHousekeeping(database: Database = db(), now = new Date()): Promise<HousekeepingReport> {
  const step = async (name: string, fn: () => Promise<number>) => {
    try {
      return await fn();
    } catch (error) {
      console.error(`[housekeeping] ${name} failed: ${error instanceof Error ? error.message : "unknown"}`);
      void reportError(error, { source: "housekeeping", tags: { step: name } });
      return 0;
    }
  };
  return {
    canceledSubscriptions: await step("subscriptions", () => cancelDeletedUsersSubscriptions(database)),
    purgedGames: await step("purge games", () => purgeDeletedGames(database, now)),
  };
}
