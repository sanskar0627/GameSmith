import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const clerk = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("@clerk/nextjs/server", () => ({
  auth: async () => ({ userId: clerk.userId, orgId: null, redirectToSignIn: () => {} }),
  currentUser: async () => null,
}));

import { PUT as writeRoute } from "@/app/api/games/[gameId]/files/[...path]/route";
import { GET as fileRoute } from "@/app/api/games/[gameId]/versions/[version]/files/[...path]/route";
import { POST as restoreRoute } from "@/app/api/games/[gameId]/versions/[version]/restore/route";
import { GET as detailRoute } from "@/app/api/games/[gameId]/versions/[version]/route";
import { GET as listRoute, POST as saveRoute } from "@/app/api/games/[gameId]/versions/route";
import { db } from "@/lib/db";
import { agentRuns, gameVersions, games } from "@/lib/db/schema";
import { STALE_MS } from "@/lib/server/agent/service";
import { RUN_STALE_MS } from "@/lib/server/games/lock";
import { diffFiles, lineChange, restoreVersion, saveVersion } from "@/lib/server/games/versions";
import { SandboxClient } from "@/lib/server/sandbox/client";
import { setSandboxClientForTests } from "@/lib/server/sandbox/service";

import { fakeManager, type FakeManager } from "./support/fake-manager";
import { createGame, createUser } from "./support/factories";

let manager: FakeManager;

beforeEach(() => {
  manager = fakeManager();
  setSandboxClientForTests(new SandboxClient("http://manager:4100", "manager-token", manager.fetchImpl));
});
afterEach(() => {
  setSandboxClientForTests(null);
  clerk.userId = null;
});

const ctx = (gameId: string) => ({ params: Promise.resolve({ gameId }) });
const vctx = (gameId: string, version: number | string) => ({ params: Promise.resolve({ gameId, version: String(version) }) });
const post = (body: unknown = {}) =>
  new Request("http://x", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });

async function ownGame() {
  await createUser("user_a");
  await createUser("user_b");
  const game = await createGame("user_a", { title: "Floating Islands" });
  clerk.userId = "user_a";
  return game;
}

async function liveRun(gameId: string, heartbeatAt = new Date()) {
  const [run] = await db()
    .insert(agentRuns)
    .values({ gameId, userId: "user_a", modelId: "anthropic/claude-sonnet-5-5", provider: "anthropic", billingMode: "byok", heartbeatAt })
    .returning();
  return run;
}

describe("diffs", () => {
  it("counts added, removed and changed files and lines", () => {
    const before = new Map([
      ["a.ts", Buffer.from("one\ntwo\nthree")],
      ["gone.ts", Buffer.from("x\ny")],
      ["same.ts", Buffer.from("same")],
    ]);
    const after = new Map([
      ["a.ts", Buffer.from("one\n2\nthree\nfour")],
      ["new.ts", Buffer.from("n")],
      ["same.ts", Buffer.from("same")],
    ]);
    const diff = diffFiles(before, after);
    expect(diff).toMatchObject({ added: 1, removed: 1, changed: 1 });
    expect(diff.files).toEqual([
      { path: "a.ts", status: "changed", added: 2, removed: 1 },
      { path: "gone.ts", status: "removed", added: 0, removed: 2 },
      { path: "new.ts", status: "added", added: 1, removed: 0 },
    ]);
    expect(lineChange("a\nb", "a\nb")).toEqual({ added: 0, removed: 0 });
  });

  it("uses the agent's stale-run window", () => {
    expect(RUN_STALE_MS).toBe(STALE_MS);
  });
});

describe("saving versions", () => {
  it("snapshots the live files as the next version", async () => {
    const game = await ownGame();
    const res = await saveRoute(post({ label: "  Before the boss  " }), ctx(game.id));
    expect(res.status).toBe(201);
    const { version } = (await res.json()) as { version: { version: number; label: string; restorable: boolean } };
    expect(version).toMatchObject({ version: 1, label: "Before the boss", restorable: true });
    expect(manager.state.snapshots.get("v1")?.get("src/main.ts")).toBe("start()");
    const [row] = await db().select().from(games).where(eq(games.id, game.id));
    expect(row).toMatchObject({ currentVersion: 1, status: "ready" });

    // Nothing changed since v1: no empty versions.
    const again = await saveRoute(post({ label: "again" }), ctx(game.id));
    expect(again.status).toBe(409);
    expect(await again.json()).toEqual({ error: "Nothing changed since v1." });

    manager.state.files.set("src/main.ts", "start(); boss()");
    const second = (await (await saveRoute(post(), ctx(game.id))).json()) as { version: { version: number; label: string; filesChanged: number } };
    expect(second.version).toMatchObject({ version: 2, label: "Saved by hand", filesChanged: 1 });

    const list = (await (await listRoute(new Request("http://x"), ctx(game.id))).json()) as { versions: { version: number }[] };
    expect(list.versions.map((v) => v.version)).toEqual([2, 1]);
  });

  it("wakes a sleeping sandbox first", async () => {
    const game = await ownGame();
    expect(manager.state.running).toBe(false);
    await saveVersion("user_a", game.id, "first");
    expect(manager.calls).toContain(`POST /v1/sandboxes/${game.id}/start`);
  });

  it("is owner only", async () => {
    const game = await ownGame();
    clerk.userId = "user_b";
    expect((await saveRoute(post(), ctx(game.id))).status).toBe(404);
    expect((await listRoute(new Request("http://x"), ctx(game.id))).status).toBe(404);
    clerk.userId = null;
    expect((await saveRoute(post(), ctx(game.id))).status).toBe(401);
    expect((await listRoute(new Request("http://x"), ctx(game.id))).status).toBe(401);
    expect(manager.calls).toEqual([]);
  });
});

describe("restoring versions", () => {
  async function twoVersions() {
    const game = await ownGame();
    manager.state.files.set("src/main.ts", "version one");
    await saveVersion("user_a", game.id, "One");
    manager.state.files.set("src/main.ts", "version two");
    manager.state.files.set("src/boss.ts", "boss");
    await saveVersion("user_a", game.id, "Two");
    return game;
  }

  it("brings old files back as a new version, keeping history", async () => {
    const game = await twoVersions();
    const startsBefore = manager.state.starts;
    const res = await restoreRoute(new Request("http://x", { method: "POST" }), vctx(game.id, 1));
    expect(res.status).toBe(201);
    const body = (await res.json()) as { version: { version: number; label: string; prompt: string }; kept: unknown };
    expect(body.kept).toBeNull();
    expect(body.version).toMatchObject({ version: 3, label: "Restored v1", prompt: "Restore v1: One" });
    // The sandbox restarted from v1's snapshot (new preview link) and has its files.
    expect(manager.calls).toContain(`POST /v1/sandboxes/${game.id}/start`);
    expect(manager.state.starts).toBeGreaterThan(startsBefore);
    expect(manager.state.files.get("src/main.ts")).toBe("version one");
    expect(manager.state.files.has("src/boss.ts")).toBe(false);
    expect(manager.state.snapshots.get("v3")?.get("src/main.ts")).toBe("version one");

    const rows = await db().select().from(gameVersions).where(eq(gameVersions.gameId, game.id));
    expect(rows.map((r) => r.number).sort()).toEqual([1, 2, 3]);
    const [row] = await db().select().from(games).where(eq(games.id, game.id));
    expect(row.currentVersion).toBe(3);
  });

  it("keeps unsaved edits as their own version before restoring", async () => {
    const game = await twoVersions();
    manager.state.files.set("src/main.ts", "hand edit nobody saved");
    const result = await restoreVersion("user_a", game.id, 1);
    expect(result.kept).toMatchObject({ version: 3, label: "Edits before restoring v1" });
    expect(result.version).toMatchObject({ version: 4, label: "Restored v1" });
    expect(manager.state.snapshots.get("v3")?.get("src/main.ts")).toBe("hand edit nobody saved");
    expect(manager.state.files.get("src/main.ts")).toBe("version one");
  });

  it("explains versions that can't be restored", async () => {
    const game = await twoVersions();
    await db().insert(gameVersions).values({ gameId: game.id, number: 3, label: "old", status: "ready", snapshotKey: null });
    const noSnapshot = await restoreRoute(new Request("http://x"), vctx(game.id, 3));
    expect(noSnapshot.status).toBe(409);
    expect((await restoreRoute(new Request("http://x"), vctx(game.id, 99))).status).toBe(404);
    expect((await restoreRoute(new Request("http://x"), vctx(game.id, "abc"))).status).toBe(404);
    // A snapshot that went missing (e.g. a copied game) is a clear 409, not a crash.
    manager.state.snapshots.delete("v1");
    const missing = await restoreRoute(new Request("http://x"), vctx(game.id, 1));
    expect(missing.status).toBe(409);
    expect(await missing.json()).toEqual({ error: "The saved files for this version are missing." });
  });

  it("is refused while the agent is working, allowed once its run is dead", async () => {
    const game = await twoVersions();
    const run = await liveRun(game.id);
    const res = await restoreRoute(new Request("http://x"), vctx(game.id, 1));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "busy", error: expect.stringContaining("Smith is working") });
    expect(manager.state.files.get("src/main.ts")).toBe("version two");

    // Same for saving a version and for hand edits in the editor.
    expect((await saveRoute(post(), ctx(game.id))).status).toBe(409);
    const write = await writeRoute(new Request("http://x", { method: "PUT", body: "edit" }), {
      params: Promise.resolve({ gameId: game.id, path: ["src", "main.ts"] }),
    });
    expect(write.status).toBe(409);
    expect(manager.state.files.get("src/main.ts")).toBe("version two");

    // A run whose worker stopped sending heartbeats doesn't block anything.
    await db().update(agentRuns).set({ heartbeatAt: new Date(Date.now() - STALE_MS - 1000) }).where(eq(agentRuns.id, run.id));
    expect((await restoreRoute(new Request("http://x"), vctx(game.id, 1))).status).toBe(201);
  });

  it("makes a run that starts meanwhile wait for the restore", async () => {
    const game = await twoVersions();
    let release!: () => void;
    let started!: () => void;
    const startCalled = new Promise<void>((r) => (started = r));
    manager.state.gate = new Promise<void>((r) => (release = r));
    manager.state.onStart = () => started();

    const restoring = restoreVersion("user_a", game.id, 1);
    await startCalled;
    let inserted = false;
    const insert = liveRun(game.id).then((run) => {
      inserted = true;
      return run;
    });
    await new Promise((r) => setTimeout(r, 300));
    // The agent_runs insert is blocked by the lock on the game row.
    expect(inserted).toBe(false);
    release();
    const result = await restoring;
    await insert;
    expect(inserted).toBe(true);
    expect(result.version.version).toBe(3);
  });

  it("serializes two restores so version numbers never collide", async () => {
    const game = await twoVersions();
    const [a, b] = await Promise.all([restoreVersion("user_a", game.id, 1), restoreVersion("user_a", game.id, 2)]);
    expect(new Set([a.version.version, b.version.version])).toEqual(new Set([3, 4]));
  });

  it("is owner only", async () => {
    const game = await twoVersions();
    clerk.userId = "user_b";
    expect((await restoreRoute(new Request("http://x"), vctx(game.id, 1))).status).toBe(404);
    clerk.userId = null;
    expect((await restoreRoute(new Request("http://x"), vctx(game.id, 1))).status).toBe(401);
    expect(manager.state.files.get("src/main.ts")).toBe("version two");
  });
});

describe("looking at a version", () => {
  it("lists its files, what changed since the previous version, and serves a file", async () => {
    const game = await ownGame();
    manager.state.files.set("src/main.ts", "one");
    await saveVersion("user_a", game.id, "One");
    manager.state.files.set("src/main.ts", "one\ntwo");
    manager.state.files.set("src/new.ts", "fresh");
    await saveVersion("user_a", game.id, "Two");

    const res = await detailRoute(new Request("http://x"), vctx(game.id, 2));
    expect(res.status).toBe(200);
    const detail = (await res.json()) as { files: { path: string }[]; diff: { files: unknown[] }; comparedTo: number };
    expect(detail.files.map((f) => f.path)).toContain("src/new.ts");
    expect(detail.comparedTo).toBe(1);
    expect(detail.diff.files).toEqual([
      { path: "src/main.ts", status: "changed", added: 1, removed: 0 },
      { path: "src/new.ts", status: "added", added: 1, removed: 0 },
    ]);
    const first = (await (await detailRoute(new Request("http://x"), vctx(game.id, 1))).json()) as { diff: unknown };
    expect(first.diff).toBeNull();

    const file = await fileRoute(new Request("http://x"), { params: Promise.resolve({ gameId: game.id, version: "1", path: ["src", "main.ts"] }) });
    expect(await file.text()).toBe("one");
    const missing = await fileRoute(new Request("http://x"), { params: Promise.resolve({ gameId: game.id, version: "1", path: ["src", "new.ts"] }) });
    expect(missing.status).toBe(404);

    clerk.userId = "user_b";
    expect((await detailRoute(new Request("http://x"), vctx(game.id, 2))).status).toBe(404);
    expect(
      (await fileRoute(new Request("http://x"), { params: Promise.resolve({ gameId: game.id, version: "1", path: ["src", "main.ts"] }) })).status,
    ).toBe(404);
    clerk.userId = null;
    expect((await detailRoute(new Request("http://x"), vctx(game.id, 2))).status).toBe(401);
  });
});
