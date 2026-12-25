import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { db } from "@/lib/db";
import { customModels, games, providerKeys, runUsage, subscriptions, users } from "@/lib/db/schema";
import { deleteAccountAction, markWelcomedAction } from "@/lib/server/account-actions";
import { setRevokeSubscriptionForTests } from "@/lib/server/account-cleanup";
import { LocalDiskStorage, setBuildStorageForTests } from "@/lib/server/games/storage";
import { SandboxClient } from "@/lib/server/sandbox/client";
import { setSandboxClientForTests } from "@/lib/server/sandbox/service";
import { handleClerkEvent } from "@/lib/server/webhooks/clerk";
import { ensureUser, softDeleteUser } from "@/lib/server/users";

import { fakeManager, type FakeManager } from "./support/fake-manager";
import { createGame, createUser } from "./support/factories";

let manager: FakeManager;
const revoked: string[] = [];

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
  manager = fakeManager();
  setSandboxClientForTests(new SandboxClient("http://manager:4100", "manager-token", manager.fetchImpl));
  setBuildStorageForTests(new LocalDiskStorage(mkdtempSync(path.join(tmpdir(), "account-"))));
  revoked.length = 0;
  setRevokeSubscriptionForTests(async (id) => void revoked.push(id));
});

afterEach(() => {
  setSandboxClientForTests(null);
  setBuildStorageForTests(null);
  setRevokeSubscriptionForTests(null);
});

async function expectPurged(id: string, gameIds: string[]) {
  expect(await db().select().from(games).where(eq(games.ownerId, id))).toHaveLength(0);
  expect([...manager.state.destroyed].sort()).toEqual([...gameIds].sort());
}

describe("softDeleteUser (Clerk user.deleted webhook)", () => {
  it("takes every game offline, removes keys and custom models, and can run twice", async () => {
    const { binned } = await seedAccount("user_a");
    await softDeleteUser("user_a");
    await softDeleteUser("user_a");
    await expectOffline("user_a");
    const [bin] = await db().select().from(games).where(eq(games.id, binned.id));
    expect(bin.deletedAt?.toISOString()).toBe("2026-12-01T00:00:00.000Z");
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

  it("cancels the subscription, deletes the Clerk user, then removes the data, games and sandboxes", async () => {
    clerk.userId = "user_a";
    const { game, binned } = await seedAccount("user_a");
    await db().insert(subscriptions).values({ id: "sub_a", userId: "user_a", plan: "forge", status: "active" });
    expect(await deleteAccountAction(" Delete My Account ")).toEqual({ ok: true });
    expect(revoked).toEqual(["sub_a"]);
    const [sub] = await db().select().from(subscriptions).where(eq(subscriptions.id, "sub_a"));
    expect(sub.status).toBe("canceled");
    expect(clerk.deleteUser).toHaveBeenCalledWith("user_a");
    await expectOffline("user_a");
    await expectPurged("user_a", [game.id, binned.id]);
    expect(await db().select().from(runUsage).where(eq(runUsage.userId, "user_a"))).toHaveLength(1);
    await expect(ensureUser()).rejects.toThrow("REDIRECT:/");
  });

  it("deletes nothing when the subscription can't be canceled", async () => {
    clerk.userId = "user_d";
    await seedAccount("user_d");
    await db().insert(subscriptions).values({ id: "sub_d", userId: "user_d", plan: "forge", status: "active" });
    setRevokeSubscriptionForTests(async () => {
      throw new Error("polar down");
    });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await deleteAccountAction("delete my account");
    error.mockRestore();
    expect(result).toEqual({ ok: false, error: expect.stringMatching(/subscription/) });
    expect(clerk.deleteUser).not.toHaveBeenCalled();
    const [user] = await db().select().from(users).where(eq(users.id, "user_d"));
    expect(user.deletedAt).toBeNull();
    expect(await db().select().from(games).where(eq(games.ownerId, "user_d"))).toHaveLength(2);
    expect(manager.state.destroyed).toEqual([]);
  });

  it("leaves games for housekeeping when a sandbox can't be destroyed yet", async () => {
    clerk.userId = "user_e";
    await seedAccount("user_e");
    manager.state.destroyError = "manager down";
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await deleteAccountAction("delete my account")).toEqual({ ok: true });
    error.mockRestore();
    await expectOffline("user_e");
    expect(await db().select().from(games).where(eq(games.ownerId, "user_e"))).toHaveLength(2);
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

describe("markWelcomedAction", () => {
  it("remembers the first-run welcome on the account, once", async () => {
    clerk.userId = null;
    await expect(markWelcomedAction()).rejects.toThrow("REDIRECT_TO_SIGN_IN");
    clerk.userId = "user_w";
    await createUser("user_w");
    await createUser("user_x");
    expect(await markWelcomedAction()).toEqual({ ok: true });
    const [first] = await db().select().from(users).where(eq(users.id, "user_w"));
    expect(first.welcomedAt).toBeInstanceOf(Date);
    await markWelcomedAction();
    const [again] = await db().select().from(users).where(eq(users.id, "user_w"));
    expect(again.welcomedAt?.getTime()).toBe(first.welcomedAt?.getTime());
    const [other] = await db().select().from(users).where(eq(users.id, "user_x"));
    expect(other.welcomedAt).toBeNull();
  });
});
