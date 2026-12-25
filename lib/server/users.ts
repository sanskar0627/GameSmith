import "server-only";

import { currentUser, type UserJSON } from "@clerk/nextjs/server";
import { and, eq, isNull } from "drizzle-orm";
import { headers } from "next/headers";
import { cache } from "react";

import { requireUser } from "@/lib/auth";
import { db, type Executor } from "@/lib/db";
import { explainDbError } from "@/lib/db/errors";
import { customModels, games, providerKeys, users, type User } from "@/lib/db/schema";
import { reportError } from "@/lib/observability/report";
import { runAfterResponse } from "@/lib/server/notify/defer";
import { clientIpFromHeaders, notifyNewUser } from "@/lib/server/notify/new-user";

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

export function profileFromClerkUser(user: ClerkBackendUser): UserProfile {
  const primary = user.primaryEmailAddress ?? user.emailAddresses[0];
  return {
    id: user.id,
    email: primary?.emailAddress ?? null,
    name: joinName(user.firstName, user.lastName) ?? user.username ?? null,
    imageUrl: user.imageUrl || null,
  };
}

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
  await database.update(games).set({ visibility: "private" }).where(eq(games.ownerId, id));
}

export async function getUserById(id: string, database: Executor = db()): Promise<User | null> {
  const [row] = await database.select().from(users).where(eq(users.id, id)).limit(1);
  return row ?? null;
}

export const ensureUser = cache(async (): Promise<User> => {
  const { userId } = await requireUser();
  let existing: User | null;
  try {
    existing = await getUserById(userId);
  } catch (error) {
    throw explainDbError(error);
  }
  if (existing?.deletedAt) {
    return requireUserAfterDeletion();
  }
  if (existing) return existing;

  const clerkUser = await currentUser();
  if (!clerkUser || clerkUser.id !== userId) {
    throw new Error("Signed-in user could not be loaded from Clerk");
  }
  const profile = profileFromClerkUser(clerkUser);
  await upsertUser(profile);
  const created = await getUserById(userId);
  if (!created) throw new Error("User row was not created");
  await scheduleFirstVisitNotice(profile, clerkUser.externalAccounts?.[0]?.provider ?? null);
  return created;
});

async function requestIp(): Promise<string | null> {
  try {
    return clientIpFromHeaders(await headers());
  } catch {
    return null;
  }
}

async function scheduleFirstVisitNotice(profile: UserProfile, provider: string | null): Promise<void> {
  try {
    const ip = await requestIp();
    runAfterResponse("new-user-first-visit", () =>
      notifyNewUser({
        userId: profile.id,
        name: profile.name,
        email: profile.email,
        provider: provider ?? (profile.email ? "email" : null),
        ip,
        source: "first-visit",
      }),
    );
  } catch (error) {
    void reportError(error, { source: "notify", tags: { kind: "new-user", userId: profile.id } });
  }
}

async function requireUserAfterDeletion(): Promise<never> {
  const { redirect } = await import("next/navigation");
  return redirect("/");
}
