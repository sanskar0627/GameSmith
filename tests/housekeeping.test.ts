import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@clerk/nextjs/server", () => ({
  auth: async () => ({ userId: null, orgId: null, redirectToSignIn: () => {} }),
  currentUser: async () => null,
}));
vi.mock("next/cache", () => ({ refresh: vi.fn(), revalidatePath: vi.fn() }));

import { GET as contentRoute } from "@/app/play/[gameId]/b/[key]/[[...path]]/route";
import { db } from "@/lib/db";
import { gameBuilds, games, subscriptions, users } from "@/lib/db/schema";
import {
  AccountDeletionError,
  cancelSubscriptions,
  gameStoragePrefixes,
  purgeGames,
  setRevokeSubscriptionForTests,
} from "@/lib/server/account-cleanup";
import { assetKey } from "@/lib/server/assets/service";
import { restoreGame, softDeleteGame } from "@/lib/server/games/queries";
import { playableGame, publishGame } from "@/lib/server/games/publish";
import { buildFileKey, LocalDiskStorage, setBuildStorageForTests } from "@/lib/server/games/storage";
import { GAME_RETENTION_DAYS, purgeDeletedGames, runHousekeeping } from "@/lib/server/housekeeping";
import { SandboxClient } from "@/lib/server/sandbox/client";
import { setSandboxClientForTests } from "@/lib/server/sandbox/service";
import { shipKey } from "@/lib/server/ship/assets";

import { fakeManager, type FakeManager } from "./support/fake-manager";
import { createGame, createUser } from "./support/factories";

let manager: FakeManager;
let storageDir: string;
const revoked: string[] = [];
const DAY = 24 * 3600_000;

beforeEach(() => {
  manager = fakeManager();
  setSandboxClientForTests(new SandboxClient("http://manager:4100", "manager-token", manager.fetchImpl));
  storageDir = mkdtempSync(path.join(tmpdir(), "housekeeping-"));
  setBuildStorageForTests(new LocalDiskStorage(storageDir));
  revoked.length = 0;
  setRevokeSubscriptionForTests(async (id) => void revoked.push(id));
});

afterEach(() => {
  setSandboxClientForTests(null);
  setBuildStorageForTests(null);
  setRevokeSubscriptionForTests(null);
});

function seedFiles(gameId: string) {
  for (const prefix of gameStoragePrefixes(gameId)) {
    mkdirSync(path.join(storageDir, prefix), { recursive: true });
    writeFileSync(path.join(storageDir, prefix, "file.bin"), "x");
  }
}

const hasFiles = (gameId: string) => gameStoragePrefixes(gameId).some((p) => existsSync(path.join(storageDir, p)));
const gameRow = async (id: string) => (await db().select().from(games).where(eq(games.id, id)))[0] ?? null;

async function content(src: string) {
  const m = /^\/play\/([^/]+)\/b\/([^/]+)\/(.*)$/.exec(src)!;
  return contentRoute(new Request(`http://x${src}`), {
    params: Promise.resolve({ gameId: m[1]!, key: m[2]!, path: m[3] ? m[3].split("/") : undefined }),
  });
}

describe("storage prefixes", () => {
  it("cover every per-game key the app writes", async () => {
    const id = "11111111-1111-4111-8111-111111111111";
    const prefixes = gameStoragePrefixes(id);
    const keys = [buildFileKey(id, "b1", "index.html"), assetKey({ gameId: id, id: "a1" }, "source.glb"), shipKey(id, "icon.png")];
    for (const key of keys) expect(prefixes.some((p) => key.startsWith(`${p}/`))).toBe(true);
  });
});

describe("purgeDeletedGames", () => {
  it(`purges games deleted more than ${GAME_RETENTION_DAYS} days ago, sandbox and files first`, async () => {
    await createUser("hk_a");
    const now = new Date("2026-12-25T12:00:00Z");
    const old = await createGame("hk_a", { deletedAt: new Date(now.getTime() - (GAME_RETENTION_DAYS + 1) * DAY) });
    const recent = await createGame("hk_a", { deletedAt: new Date(now.getTime() - 5 * DAY) });
    const live = await createGame("hk_a");
    for (const g of [old, recent, live]) seedFiles(g.id);

    expect(await purgeDeletedGames(db(), now)).toBe(1);
    expect(await gameRow(old.id)).toBeNull();
    expect(manager.state.destroyed).toEqual([old.id]);
    expect(hasFiles(old.id)).toBe(false);

    expect(await gameRow(recent.id)).not.toBeNull();
    expect(await gameRow(live.id)).not.toBeNull();
    expect(hasFiles(recent.id)).toBe(true);
    expect(hasFiles(live.id)).toBe(true);
    expect(await purgeDeletedGames(db(), now)).toBe(0);
  });

  it("purges a deleted account's games at once", async () => {
    await createUser("hk_b");
    const game = await createGame("hk_b", { deletedAt: new Date() });
    await db().update(users).set({ deletedAt: new Date() }).where(eq(users.id, "hk_b"));
    expect(await purgeDeletedGames()).toBe(1);
    expect(await gameRow(game.id)).toBeNull();
  });

  it("keeps the row when the sandbox can't be destroyed, so the next pass retries", async () => {
    await createUser("hk_c");
    const game = await createGame("hk_c", { deletedAt: new Date(Date.now() - 40 * DAY) });
    manager.state.destroyError = "manager down";
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await purgeDeletedGames()).toBe(0);
    error.mockRestore();
    expect(await gameRow(game.id)).not.toBeNull();
    manager.state.destroyError = null;
    expect(await purgeDeletedGames()).toBe(1);
    expect(await gameRow(game.id)).toBeNull();
  });

  it("never purges a game that is not deleted", async () => {
    await createUser("hk_d");
    const live = await createGame("hk_d");
    seedFiles(live.id);
    expect(await purgeGames([live.id])).toEqual({ purged: [], failed: [] });
    expect(await gameRow(live.id)).not.toBeNull();
    expect(manager.state.destroyed).toEqual([]);
    expect(hasFiles(live.id)).toBe(true);
  });
});

describe("restoring a deleted game", () => {
  it("brings its published /play build back, and housekeeping leaves it alone inside the retention window", async () => {
    await createUser("hk_e");
    const game = await createGame("hk_e", { title: "Moon Hop", currentVersion: 2, status: "ready", visibility: "link" });
    await publishGame("hk_e", game.id);
    const url = (await playableGame(game.id, null))!.build!.src;
    expect((await content(url)).status).toBe(200);

    await softDeleteGame("hk_e", game.id);
    expect((await content(url)).status).toBe(404);
    expect(await runHousekeeping()).toEqual({ purgedGames: 0, canceledSubscriptions: 0 });
    expect(await db().select().from(gameBuilds).where(eq(gameBuilds.gameId, game.id))).toHaveLength(1);

    await restoreGame("hk_e", game.id);
    expect((await content(url)).status).toBe(200);
    expect((await playableGame(game.id, null))?.build?.src).toBe(url);
  });
});

describe("subscriptions", () => {
  async function subscribe(userId: string, id: string, status = "active") {
    await db().insert(subscriptions).values({ id, userId, plan: "forge", status });
  }

  it("cancelSubscriptions revokes live ones in Polar and records it", async () => {
    await createUser("hk_f");
    await subscribe("hk_f", "sub_live");
    await subscribe("hk_f", "sub_old", "canceled");
    expect(await cancelSubscriptions("hk_f")).toBe(1);
    expect(revoked).toEqual(["sub_live"]);
    const rows = await db().select().from(subscriptions).where(eq(subscriptions.userId, "hk_f"));
    expect(rows.every((r) => r.status === "canceled")).toBe(true);
    expect(await cancelSubscriptions("hk_f")).toBe(0);
  });

  it("cancelSubscriptions stops on a Polar failure and leaves the row live", async () => {
    await createUser("hk_g");
    await subscribe("hk_g", "sub_g");
    setRevokeSubscriptionForTests(async () => {
      throw new Error("polar down");
    });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(cancelSubscriptions("hk_g")).rejects.toBeInstanceOf(AccountDeletionError);
    error.mockRestore();
    const [row] = await db().select().from(subscriptions).where(eq(subscriptions.id, "sub_g"));
    expect(row.status).toBe("active");
  });

  it("housekeeping cancels subscriptions of accounts deleted from the Clerk dashboard", async () => {
    await createUser("hk_h");
    await createUser("hk_i");
    await subscribe("hk_h", "sub_h");
    await subscribe("hk_i", "sub_i");
    await db().update(users).set({ deletedAt: new Date() }).where(eq(users.id, "hk_h"));
    expect(await runHousekeeping()).toEqual({ purgedGames: 0, canceledSubscriptions: 1 });
    expect(revoked).toEqual(["sub_h"]);
  });
});
