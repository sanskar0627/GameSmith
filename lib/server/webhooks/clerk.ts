import "server-only";

import type { WebhookEvent } from "@clerk/nextjs/server";

import { db, type Database } from "@/lib/db";
import { webhookEvents } from "@/lib/db/schema";
import { reportError } from "@/lib/observability/report";
import { cancelSubscriptions } from "@/lib/server/account-cleanup";
import { profileFromUserJSON, softDeleteUser, upsertUser } from "@/lib/server/users";

export type ClerkWebhookResult = "processed" | "duplicate" | "ignored";

export async function handleClerkEvent(
  deliveryId: string,
  event: WebhookEvent,
  database: Database = db(),
): Promise<ClerkWebhookResult> {
  if (event.type !== "user.created" && event.type !== "user.updated" && event.type !== "user.deleted") {
    return "ignored";
  }

  const result = await database.transaction(async (tx): Promise<ClerkWebhookResult> => {
    const inserted = await tx
      .insert(webhookEvents)
      .values({ id: deliveryId, source: "clerk", type: event.type })
      .onConflictDoNothing()
      .returning({ id: webhookEvents.id });
    if (inserted.length === 0) return "duplicate";

    if (event.type === "user.deleted") {
      if (event.data.id) await softDeleteUser(event.data.id, tx);
    } else {
      await upsertUser(profileFromUserJSON(event.data), tx);
    }
    return "processed";
  });

  if (result === "processed" && event.type === "user.deleted" && event.data.id) {
    const userId = event.data.id;
    await cancelSubscriptions(userId, database).catch((error) => {
      void reportError(error, { source: "clerk-webhook", tags: { kind: "cancel-subscriptions", userId } });
    });
  }
  return result;
}
