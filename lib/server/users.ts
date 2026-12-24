import "server-only";

import { currentUser, type UserJSON } from "@clerk/nextjs/server";
import { and, eq, isNull } from "drizzle-orm";
import { cache } from "react";

import { requireUser } from "@/lib/auth";
import { db, type Executor } from "@/lib/db";
import { explainDbError } from "@/lib/db/errors";
import { customModels, games, providerKeys, users, type User } from "@/lib/db/schema";

/** The subset of a Clerk user that GameSmith stores. */
export type UserProfile = {
  id: string;
  email: string | null;
  name: string | null;
  imageUrl: string | null;
};

function joinName(first: string | null | undefined, last: string | null | undefined) {
  const name = [first, last].filter(Boolean).join(" ").trim();
  return name || null;
}

/** Maps a Clerk webhook payload (`user.created` / `user.updated`). */
export function profileFromUserJSON(data: UserJSON): UserProfile {
  const primary =
    data.email_addresses.find((e) => e.id === data.primary_email_address_id) ?? data.email_addresses[0];
  return {
    id: data.id,
    email: primary?.email_address ?? null,
    name: joinName(data.first_name, data.last_name) ?? data.username ?? null,
    imageUrl: data.image_url || null,
  };
}

type ClerkBackendUser = NonNullable<Awaited<ReturnType<typeof currentUser>>>;

/** Maps the Clerk backend `User` object returned by `currentUser()`. */
export function profileFromClerkUser(user: ClerkBackendUser): UserProfile {
  const primary = user.primaryEmailAddress ?? user.emailAddresses[0];
  return {
    id: user.id,
    email: primary?.emailAddress ?? null,
    name: joinName(user.firstName, user.lastName) ?? user.username ?? null,
    imageUrl: user.imageUrl || null,
  };
}

/**
 * Creates or refreshes a user row. Never revives a deleted user: a late
 * `user.updated` delivery after `user.deleted` is ignored.
 */
export async function upsertUser(profile: UserProfile, database: Executor = db()): Promise<void> {
  const fields = { email: profile.email, name: profile.name, imageUrl: profile.imageUrl };
  await database
    .insert(users)
    .values({ id: profile.id, ...fields })
    .onConflictDoUpdate({
      target: users.id,
      set: { ...fields, updatedAt: new Date() },
      setWhere: isNull(users.deletedAt),
    });
}

/**
 * Marks a user deleted: clears personal fields, destroys saved provider keys
 * and custom models, and takes every game offline (deleted and private, so
 * share links stop working at once). Rows stay for the billing record until
 * the Phase 12 cleanup job purges them. Safe to run twice (webhook retries,
 * or the webhook arriving after the in-app delete).
 */
export async function softDeleteUser(id: string, database: Executor = db()): Promise<void> {
  const now = new Date();
  await database
    .update(users)
    .set({ email: null, name: null, imageUrl: null, deletedAt: now })
    .where(and(eq(users.id, id), isNull(users.deletedAt)));
  await database.delete(providerKeys).where(eq(providerKeys.userId, id));
  await database.delete(customModels).where(eq(customModels.userId, id));
  await database
    .update(games)
    .set({ deletedAt: now, visibility: "private" })
    .where(and(eq(games.ownerId, id), isNull(games.deletedAt)));
  // Games already in the bin still lose their share links.
  await database.update(games).set({ visibility: "private" }).where(eq(games.ownerId, id));
}

export async function getUserById(id: string, database: Executor = db()): Promise<User | null> {
  const [row] = await database.select().from(users).where(eq(users.id, id)).limit(1);
  return row ?? null;
}

/**
 * The signed-in user's row, created on first visit if the Clerk webhook has
 * not delivered yet (or cannot reach this machine, as in local development).
 * Cached per request.
 */
export const ensureUser = cache(async (): Promise<User> => {
  const { userId } = await requireUser();
  let existing: User | null;
  try {
    existing = await getUserById(userId);
  } catch (error) {
    // First query of every app page: say how to fix a missing/unmigrated database.
    throw explainDbError(error);
  }
  if (existing?.deletedAt) {
    // A deleted account whose Clerk session outlived it: never recreate or serve it.
    return requireUserAfterDeletion();
  }
  if (existing) return existing;

  const clerkUser = await currentUser();
  if (!clerkUser || clerkUser.id !== userId) {
    throw new Error("Signed-in user could not be loaded from Clerk");
  }
  await upsertUser(profileFromClerkUser(clerkUser));
  const created = await getUserById(userId);
  if (!created) throw new Error("User row was not created");
  return created;
});

/** Deleted accounts go to the home page (not sign-in, which would bounce a still-live session back). */
async function requireUserAfterDeletion(): Promise<never> {
  const { redirect } = await import("next/navigation");
  return redirect("/");
}
