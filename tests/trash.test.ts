import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const clerk = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("@clerk/nextjs/server", () => ({
  auth: async () => ({
    userId: clerk.userId,
    orgId: null,
    redirectToSignIn: () => {
      throw new Error("REDIRECT_TO_SIGN_IN");
    },
  }),
  currentUser: async () => null,
}));
const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/cache", () => ({ refresh }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

import GameLayout from "@/app/(app)/g/[gameId]/layout";
import { db } from "@/lib/db";
import { gameVersions, games, messages } from "@/lib/db/schema";
import { daysLeft, daysLeftLabel, purgeAt, TRASH_DAYS } from "@/lib/games/trash";
import { deleteGameAction, emptyTrashAction, purgeGameAction, restoreGameAction } from "@/lib/server/games/actions";
import { LocalDiskStorage, setBuildStorageForTests, type BuildStorage } from "@/lib/server/games/storage";
import { listTrash, purgeExpiredGames, purgeGame, trashCount } from "@/lib/server/games/trash";

import { createGame, createUser } from "./support/factories";

let storage: BuildStorage;
const DAY = 86_400_000;

beforeAll(() => {
  storage = new LocalDiskStorage(mkdtempSync(path.join(tmpdir(), "trash-")));
  setBuildStorageForTests(storage);
});
afterAll(() => setBuildStorageForTests(null));

async function seedFiles(gameId: string) {
  const bytes = new TextEncoder().encode("x");
  await storage.put(`${gameId}/build/index.html`, bytes);
  await storage.put(`assets/${gameId}/a1/model.glb`, bytes);
  await storage.put(`ship/${gameId}/icon.png`, bytes);
}

async function filesLeft(gameId: string) {
  const keys = [`${gameId}/build/index.html`, `assets/${gameId}/a1/model.glb`, `ship/${gameId}/icon.png`];
  const found = await Promise.all(keys.map((k) => storage.get(k)));
  return found.filter(Boolean).length;
}

async function exists(gameId: string) {
  return (await db().select({ id: games.id }).from(games).where(eq(games.id, gameId))).length === 1;
}

describe("trash", () => {
  beforeEach(async () => {
    refresh.mockClear();
    await createUser("user_a");
    await createUser("user_b");
  });

  it("lists only the caller's deleted games, newest deletion first", async () => {
    const now = Date.now();
    const older = await createGame("user_a", { title: "Older", deletedAt: new Date(now - 3 * DAY) });
    const newer = await createGame("user_a", { title: "Newer", deletedAt: new Date(now - DAY) });
    await createGame("user_a", { title: "Live" });
    await createGame("user_b", { title: "Not mine", deletedAt: new Date(now) });
    expect((await listTrash("user_a")).map((g) => g.id)).toEqual([newer.id, older.id]);
    expect(await trashCount("user_a")).toBe(2);
    expect(await trashCount("user_b")).toBe(1);
  });

  it("moves a deleted game to the trash and restores it", async () => {
    clerk.userId = "user_a";
    const game = await createGame("user_a", { title: "Round trip" });
    expect(await deleteGameAction(game.id)).toEqual({ ok: true, data: undefined });
    expect((await listTrash("user_a")).map((g) => g.id)).toEqual([game.id]);
    expect(await restoreGameAction(game.id)).toMatchObject({ ok: true, data: { id: game.id } });
    expect(await trashCount("user_a")).toBe(0);
  });

  it("deletes a trashed game forever with its rows and files", async () => {
    clerk.userId = "user_a";
    const game = await createGame("user_a", { deletedAt: new Date() });
    await db().insert(gameVersions).values({ gameId: game.id, number: 1, label: "v1", prompt: "p", status: "ready", filesChanged: 1 });
    await db().insert(messages).values({ gameId: game.id, role: "user", parts: [{ type: "text", text: "hi" }] });
    await seedFiles(game.id);

    expect(await purgeGameAction(game.id)).toEqual({ ok: true, data: undefined });
    expect(refresh).toHaveBeenCalledOnce();
    expect(await exists(game.id)).toBe(false);
    expect(await db().select().from(gameVersions).where(eq(gameVersions.gameId, game.id))).toEqual([]);
    expect(await db().select().from(messages).where(eq(messages.gameId, game.id))).toEqual([]);
    expect(await filesLeft(game.id)).toBe(0);
  });

  it("only deletes forever from the trash, never a live game", async () => {
    clerk.userId = "user_a";
    const live = await createGame("user_a");
    await seedFiles(live.id);
    expect(await purgeGameAction(live.id)).toEqual({ ok: false, error: "That game no longer exists." });
    expect(await exists(live.id)).toBe(true);
    expect(await filesLeft(live.id)).toBe(3);
  });

  it("never lets one user restore, purge or empty another user's trash", async () => {
    const theirs = await createGame("user_a", { title: "Theirs", deletedAt: new Date() });
    await seedFiles(theirs.id);
    clerk.userId = "user_b";
    expect(await restoreGameAction(theirs.id)).toEqual({ ok: false, error: "That game no longer exists." });
    expect(await purgeGameAction(theirs.id)).toEqual({ ok: false, error: "That game no longer exists." });
    expect(await emptyTrashAction()).toEqual({ ok: true, data: { deleted: 0 } });
    await expect(purgeGame("user_b", theirs.id)).rejects.toThrow("Game not found");
    expect(await exists(theirs.id)).toBe(true);
    expect((await db().select().from(games).where(eq(games.id, theirs.id)))[0]?.deletedAt).not.toBeNull();
    expect(await filesLeft(theirs.id)).toBe(3);
  });

  it("rejects bad ids and signed-out callers", async () => {
    clerk.userId = "user_a";
    expect(await purgeGameAction("not-a-uuid")).toMatchObject({ ok: false });
    clerk.userId = null;
    await expect(purgeGameAction("00000000-0000-4000-8000-000000000000")).rejects.toThrow("REDIRECT_TO_SIGN_IN");
    await expect(emptyTrashAction()).rejects.toThrow("REDIRECT_TO_SIGN_IN");
  });

  it("empties only the caller's trash", async () => {
    const a1 = await createGame("user_a", { deletedAt: new Date() });
    const a2 = await createGame("user_a", { deletedAt: new Date() });
    const live = await createGame("user_a");
    const b1 = await createGame("user_b", { deletedAt: new Date() });
    clerk.userId = "user_a";
    expect(await emptyTrashAction()).toEqual({ ok: true, data: { deleted: 2 } });
    expect(await exists(a1.id)).toBe(false);
    expect(await exists(a2.id)).toBe(false);
    expect(await exists(live.id)).toBe(true);
    expect(await exists(b1.id)).toBe(true);
  });

  it("purges games that sat in the trash past the limit", async () => {
    const now = new Date();
    const expired = await createGame("user_a", { deletedAt: new Date(now.getTime() - (TRASH_DAYS + 1) * DAY) });
    const fresh = await createGame("user_a", { deletedAt: new Date(now.getTime() - (TRASH_DAYS - 1) * DAY) });
    const otherExpired = await createGame("user_b", { deletedAt: new Date(now.getTime() - (TRASH_DAYS + 5) * DAY) });
    const live = await createGame("user_a");
    await seedFiles(expired.id);

    expect(await purgeExpiredGames({ ownerId: "user_a", now })).toBe(1);
    expect(await exists(expired.id)).toBe(false);
    expect(await filesLeft(expired.id)).toBe(0);
    expect(await exists(otherExpired.id)).toBe(true);

    expect(await purgeExpiredGames({ now })).toBe(1);
    expect(await exists(otherExpired.id)).toBe(false);
    expect(await exists(fresh.id)).toBe(true);
    expect(await exists(live.id)).toBe(true);
  });

  it("counts down the days left", () => {
    const deleted = new Date("2026-12-01T10:00:00Z");
    expect(purgeAt(deleted).toISOString()).toBe("2026-12-31T10:00:00.000Z");
    expect(daysLeft(deleted, deleted.getTime())).toBe(30);
    expect(daysLeft(deleted, deleted.getTime() + 29.5 * DAY)).toBe(1);
    expect(daysLeft(deleted, deleted.getTime() + 40 * DAY)).toBe(0);
    expect(daysLeftLabel(deleted, deleted.getTime() + 2 * DAY)).toBe("Deleted forever in 28 days");
    expect(daysLeftLabel(deleted, deleted.getTime() + 29.5 * DAY)).toBe("Deleted forever within a day");
  });
});

describe("game pages answer 404 before streaming", () => {
  beforeEach(async () => {
    await createUser("user_a");
    await createUser("user_b");
  });

  const render = (gameId: string) => GameLayout({ children: "page", params: Promise.resolve({ gameId }) });

  it("renders the owner's game", async () => {
    clerk.userId = "user_a";
    const game = await createGame("user_a");
    expect(await render(game.id)).toBe("page");
  });

  it("treats missing, foreign, deleted and malformed ids the same", async () => {
    clerk.userId = "user_a";
    const foreign = await createGame("user_b", { visibility: "public" });
    const deleted = await createGame("user_a", { deletedAt: new Date() });
    for (const id of [foreign.id, deleted.id, "00000000-0000-4000-8000-000000000000", "not-a-uuid"]) {
      await expect(render(id)).rejects.toThrow("NEXT_NOT_FOUND");
    }
  });
});
