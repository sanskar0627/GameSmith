"use server";

import { clerkClient } from "@clerk/nextjs/server";
import { and, eq, inArray } from "drizzle-orm";

import { db } from "@/lib/db";
import { agentRuns, games, sandboxes } from "@/lib/db/schema";
import { cancelRun } from "@/lib/server/agent/service";
import { stopSandbox } from "@/lib/server/sandbox/service";
import { ensureUser, softDeleteUser } from "@/lib/server/users";

import { RateLimiter } from "./rate-limit";

/**
 * Settings > General > Delete account. Stops the user's agents and
 * sandboxes, deletes the Clerk user (which ends every session), then takes
 * the data offline right away instead of waiting for Clerk's webhook (which
 * repeats the same cleanup, idempotently, when it arrives).
 */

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
  // Best effort: nothing here may block the deletion itself.
  try {
    const running = await database
      .select({ id: agentRuns.id, gameId: agentRuns.gameId })
      .from(agentRuns)
      .where(and(eq(agentRuns.userId, user.id), eq(agentRuns.status, "running")));
    await Promise.allSettled(running.map((r) => cancelRun(user.id, r.gameId, r.id)));
    const owned = database.select({ id: games.id }).from(games).where(eq(games.ownerId, user.id));
    const live = await database
      .select({ gameId: sandboxes.gameId })
      .from(sandboxes)
      .where(and(inArray(sandboxes.gameId, owned), eq(sandboxes.status, "running")));
    await Promise.allSettled(live.map((s) => stopSandbox(user.id, s.gameId)));
  } catch (error) {
    console.error(`[account] cleanup before delete failed: ${error instanceof Error ? error.name : "unknown"}`);
  }

  try {
    const clerk = await clerkClient();
    await clerk.users.deleteUser(user.id);
  } catch (error) {
    const status = (error as { status?: number })?.status;
    // Already gone at Clerk (deleted from the dashboard): still clean up here.
    if (status !== 404) {
      console.error(`[account] Clerk delete failed: ${error instanceof Error ? error.name : "unknown"}`);
      return { ok: false, error: "We couldn't delete your account just now. Nothing was removed. Try again." };
    }
  }

  await database.transaction((tx) => softDeleteUser(user.id, tx));
  return { ok: true };
}
