"use server";

import { clerkClient } from "@clerk/nextjs/server";
import { and, eq, isNull } from "drizzle-orm";

import { db } from "@/lib/db";
import { agentRuns, games, users } from "@/lib/db/schema";
import { reportError } from "@/lib/observability/report";
import { AccountDeletionError, cancelSubscriptions, purgeGames } from "@/lib/server/account-cleanup";
import { cancelRun } from "@/lib/server/agent/service";
import { ensureUser, softDeleteUser } from "@/lib/server/users";

import { RateLimiter } from "./rate-limit";

export type AccountActionResult = { ok: true } | { ok: false; error: string };

const DELETE_CONFIRMATION = "delete my account";
const attempts = new RateLimiter({ name: "account-delete", limit: 3, windowMs: 60 * 60_000 });

export async function deleteAccountAction(confirmation: string): Promise<AccountActionResult> {
  const user = await ensureUser();
  if (typeof confirmation !== "string" || confirmation.trim().toLowerCase() !== DELETE_CONFIRMATION) {
    return { ok: false, error: `Type "${DELETE_CONFIRMATION}" to confirm.` };
  }
  if (!(await attempts.take(user.id))) return { ok: false, error: "Too many attempts. Try again later." };

  const database = db();
  let canceled = 0;
  try {
    canceled = await cancelSubscriptions(user.id, database);
  } catch (error) {
    if (error instanceof AccountDeletionError) return { ok: false, error: error.message };
    console.error(`[account] canceling subscriptions failed: ${error instanceof Error ? error.name : "unknown"}`);
    void reportError(error, { source: "account", tags: { kind: "cancel-subscriptions", userId: user.id } });
    return { ok: false, error: "We couldn't cancel your subscription. Nothing was deleted. Try again in a minute." };
  }

  try {
    const running = await database
      .select({ id: agentRuns.id, gameId: agentRuns.gameId })
      .from(agentRuns)
      .where(and(eq(agentRuns.userId, user.id), eq(agentRuns.status, "running")));
    await Promise.allSettled(running.map((r) => cancelRun(user.id, r.gameId, r.id)));
  } catch (error) {
    console.error(`[account] stopping runs before delete failed: ${error instanceof Error ? error.name : "unknown"}`);
  }

  try {
    const clerk = await clerkClient();
    await clerk.users.deleteUser(user.id);
  } catch (error) {
    const status = (error as { status?: number })?.status;
    if (status !== 404) {
      console.error(`[account] Clerk delete failed: ${error instanceof Error ? error.name : "unknown"}`);
      void reportError(error, { source: "account", tags: { kind: "clerk-delete", userId: user.id } });
      return {
        ok: false,
        error: canceled
          ? "We couldn't delete your account just now. Your subscription is canceled, nothing else was removed. Try again."
          : "We couldn't delete your account just now. Nothing was removed. Try again.",
      };
    }
  }

  await database.transaction((tx) => softDeleteUser(user.id, tx));
  try {
    const owned = await database.select({ id: games.id }).from(games).where(eq(games.ownerId, user.id));
    await purgeGames(
      owned.map((g) => g.id),
      database,
    );
  } catch (error) {
    console.error(`[account] removing games after delete failed, housekeeping will retry: ${error instanceof Error ? error.name : "unknown"}`);
    void reportError(error, { source: "account", tags: { kind: "purge-games", userId: user.id } });
  }
  return { ok: true };
}

export async function markWelcomedAction(): Promise<AccountActionResult> {
  const user = await ensureUser();
  await db()
    .update(users)
    .set({ welcomedAt: new Date() })
    .where(and(eq(users.id, user.id), isNull(users.welcomedAt)));
  return { ok: true };
}
