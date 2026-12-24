import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

const clerk = vi.hoisted(() => ({
  userId: null as string | null,
  deleteUser: vi.fn(async (id: string) => ({ id })),
}));
vi.mock("@clerk/nextjs/server", () => ({
  auth: async () => ({
    userId: clerk.userId,
    orgId: null,
    redirectToSignIn: () => {
      throw new Error("REDIRECT_TO_SIGN_IN");
    },
  }),
  currentUser: async () => null,
  clerkClient: async () => ({ users: { deleteUser: clerk.deleteUser } }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
}));

import { db } from "@/lib/db";
import { customModels, games, providerKeys, runUsage, users } from "@/lib/db/schema";
import { deleteAccountAction } from "@/lib/server/account-actions";
import { handleClerkEvent } from "@/lib/server/webhooks/clerk";
import { ensureUser, softDeleteUser } from "@/lib/server/users";

import { createGame, createUser } from "./support/factories";

async function seedAccount(id: string) {
  await createUser(id);
  const game = await createGame(id, { visibility: "link" });
  const binned = await createGame(id, { visibility: "link", deletedAt: new Date("2026-12-01") });
  await db().insert(providerKeys).values({
    userId: id,
    provider: "anthropic",
    ciphertext: "x",
    iv: "x",
    tag: "x",
    keyVersion: 2,
    last4: "abcd",
  });
  await db()
    .insert(customModels)
    .values({ userId: id, apiId: "qwen/x", label: "Qwen", contextWindow: 1, maxOutput: 1, pricing: { input: 1, output: 1 } });
  await db().insert(runUsage).values({
    userId: id,
    gameId: game.id,
    provider: "anthropic",
    modelId: "anthropic/claude-sonnet-5-6",
    paidWith: "byok",
    outcome: "settled",
  });
  return { game, binned };
}

async function expectOffline(id: string) {
  const [user] = await db().select().from(users).where(eq(users.id, id));
  expect(user).toMatchObject({ email: null, name: null, imageUrl: null });
  expect(user.deletedAt).toBeInstanceOf(Date);
  expect(await db().select().from(providerKeys).where(eq(providerKeys.userId, id))).toHaveLength(0);
  expect(await db().select().from(customModels).where(eq(customModels.userId, id))).toHaveLength(0);
  const owned = await db().select().from(games).where(eq(games.ownerId, id));
  expect(owned.every((g) => g.deletedAt && g.visibility === "private")).toBe(true);
}

beforeEach(() => {
  clerk.deleteUser.mockClear();
  clerk.deleteUser.mockImplementation(async (id: string) => ({ id }));
});

describe("softDeleteUser (Clerk user.deleted webhook)", () => {
  it("takes every game offline, removes keys and custom models, and can run twice", async () => {
    const { binned } = await seedAccount("user_a");
    await softDeleteUser("user_a");
    await softDeleteUser("user_a");
    await expectOffline("user_a");
    // A game already in the bin keeps its original deletion date.
    const [bin] = await db().select().from(games).where(eq(games.id, binned.id));
    expect(bin.deletedAt?.toISOString()).toBe("2026-12-01T00:00:00.000Z");
    // Spending history stays until the cleanup job.
    expect(await db().select().from(runUsage).where(eq(runUsage.userId, "user_a"))).toHaveLength(1);
  });

  it("is what the verified webhook runs", async () => {
    await seedAccount("user_a");
    await createUser("user_b");
    const result = await handleClerkEvent("msg_1", {
      type: "user.deleted",
      data: { id: "user_a", deleted: true, object: "user" },
      object: "event",
      event_attributes: { http_request: { client_ip: "", user_agent: "" } },
    } as never);
    expect(result).toBe("processed");
    await expectOffline("user_a");
    const [other] = await db().select().from(users).where(eq(users.id, "user_b"));
    expect(other.deletedAt).toBeNull();
  });

  it("a hard delete of the user row cascades everything", async () => {
    await seedAccount("user_a");
    await db().delete(users).where(eq(users.id, "user_a"));
    for (const table of [games, providerKeys, customModels, runUsage]) {
      expect(await db().select().from(table)).toHaveLength(0);
    }
  });
});

describe("deleteAccountAction", () => {
  it("needs a signed-in user and the typed confirmation", async () => {
    clerk.userId = null;
    await expect(deleteAccountAction("delete my account")).rejects.toThrow("REDIRECT_TO_SIGN_IN");
    clerk.userId = "user_a";
    await seedAccount("user_a");
    expect(await deleteAccountAction("delete")).toMatchObject({ ok: false });
    expect(clerk.deleteUser).not.toHaveBeenCalled();
  });

  it("deletes the Clerk user first, then takes the data offline", async () => {
    clerk.userId = "user_a";
    await seedAccount("user_a");
    expect(await deleteAccountAction(" Delete My Account ")).toEqual({ ok: true });
    expect(clerk.deleteUser).toHaveBeenCalledWith("user_a");
    await expectOffline("user_a");
    // A session that outlives the account is never served again.
    await expect(ensureUser()).rejects.toThrow("REDIRECT:/");
  });

  it("removes nothing when Clerk refuses", async () => {
    clerk.userId = "user_b";
    await seedAccount("user_b");
    clerk.deleteUser.mockImplementation(async () => {
      throw Object.assign(new Error("boom"), { status: 500 });
    });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await deleteAccountAction("delete my account")).toMatchObject({ ok: false });
    error.mockRestore();
    const [user] = await db().select().from(users).where(eq(users.id, "user_b"));
    expect(user.deletedAt).toBeNull();
    expect(await db().select().from(providerKeys).where(eq(providerKeys.userId, "user_b"))).toHaveLength(1);
  });

  it("still cleans up when the Clerk user is already gone", async () => {
    clerk.userId = "user_c";
    await seedAccount("user_c");
    clerk.deleteUser.mockImplementation(async () => {
      throw Object.assign(new Error("not found"), { status: 404 });
    });
    expect(await deleteAccountAction("delete my account")).toEqual({ ok: true });
    await expectOffline("user_c");
  });
});
