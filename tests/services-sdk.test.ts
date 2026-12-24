import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@clerk/nextjs/server", () => ({ auth: async () => ({ userId: null }), currentUser: async () => null }));
vi.mock("next/cache", () => ({ refresh: vi.fn(), revalidatePath: vi.fn() }));

import { POST as achievementsRoute } from "@/app/api/v1/play/[gameId]/achievements/route";
import { GET as dailyRoute } from "@/app/api/v1/play/[gameId]/daily/route";
import { POST as eventsRoute } from "@/app/api/v1/play/[gameId]/events/route";
import { GET as boardRoute } from "@/app/api/v1/play/[gameId]/leaderboards/[board]/route";
import { POST as playerRoute } from "@/app/api/v1/play/[gameId]/player/route";
import { POST as savesRoute } from "@/app/api/v1/play/[gameId]/saves/route";
import { POST as scoresRoute } from "@/app/api/v1/play/[gameId]/scores/route";
import { POST as sessionRoute } from "@/app/api/v1/play/[gameId]/session/route";
import { db } from "@/lib/db";
import { gameServices, playLevelDaily } from "@/lib/db/schema";
import { publishGame } from "@/lib/server/games/publish";
import { LocalDiskStorage, setBuildStorageForTests } from "@/lib/server/games/storage";
import { MemoryRateLimitStore, setRateLimitStoreForTests } from "@/lib/server/rate-limit";
import { SandboxClient } from "@/lib/server/sandbox/client";
import { setSandboxClientForTests } from "@/lib/server/sandbox/service";
import { checkDisplayName, isProfane } from "@/lib/services/names";
import { injectServicesMeta } from "@/lib/services/inject";
import { parseServicesConfig } from "@/lib/services/config";
import { createServices, memoryStore, readServicesConfig, type ServicesConfig } from "@/sandbox/template/files/src/kit/services";

import { fakeManager } from "./support/fake-manager";
import { createGame, createUser } from "./support/factories";

type Handler = (request: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response> | Response;

const POSTS: Record<string, Handler> = {
  session: sessionRoute as Handler,
  scores: scoresRoute as Handler,
  saves: savesRoute as Handler,
  achievements: achievementsRoute as Handler,
  events: eventsRoute as Handler,
  player: playerRoute as Handler,
};

function apiFetch(log: string[] = [], down: { offline: boolean } = { offline: false }) {
  return async (input: string, init?: RequestInit) => {
    if (down.offline) throw new TypeError("Failed to fetch");
    const url = new URL(input);
    const [, , , , gameId, resource, extra] = url.pathname.split("/");
    log.push(`${init?.method ?? "GET"} ${resource}`);
    const request = new Request(url, { method: init?.method ?? "GET", headers: { origin: "null", ...(init?.headers as Record<string, string>) }, body: init?.body as string | undefined });
    if (resource === "leaderboards") return boardRoute(request, { params: Promise.resolve({ gameId: gameId!, board: extra! }) });
    if (resource === "daily") return dailyRoute(request, { params: Promise.resolve({ gameId: gameId! }) });
    return POSTS[resource!]!(request, { params: Promise.resolve({ gameId: gameId! }) });
  };
}

let config: ServicesConfig;

beforeEach(async () => {
  const manager = fakeManager();
  manager.state.files.set(
    "public/gamesmith.json",
    JSON.stringify({ boards: [{ id: "main", max: 100000 }], achievements: [{ id: "first-win", title: "First win" }] }),
  );
  setSandboxClientForTests(new SandboxClient("http://manager:4100", "t", manager.fetchImpl));
  setBuildStorageForTests(new LocalDiskStorage(mkdtempSync(path.join(tmpdir(), "sdk-"))));
  setRateLimitStoreForTests(new MemoryRateLimitStore());
  await createUser("dev");
  const game = await createGame("dev", { currentVersion: 1 });
  await publishGame("dev", game.id);
  const [row] = await db().select().from(gameServices).where(eq(gameServices.gameId, game.id));
  config = { api: "http://localhost:3000/api/v1/play", game: game.id, key: row!.publicKey, platform: "web" };
});

afterEach(() => {
  setSandboxClientForTests(null);
  setBuildStorageForTests(null);
  setRateLimitStoreForTests(null);
});

describe("services sdk against the real api", () => {
  it("opens a session, posts scores, reads the leaderboard, saves and unlocks", async () => {
    const log: string[] = [];
    const storage = memoryStore();
    const sdk = createServices({ config, fetch: apiFetch(log), storage, autoFlush: false });
    await sdk.ready();
    expect(sdk.mode).toBe("online");
    expect(sdk.player.name).toMatch(/^Player /);
    expect(await sdk.submitScore(40)).toMatchObject({ accepted: true, queued: false, rank: 1, best: 40 });
    const top = await sdk.leaderboard("main", { window: "daily" });
    expect(top).toEqual([expect.objectContaining({ rank: 1, score: 40, me: true })]);
    expect(await sdk.save({ coins: 12 })).toMatchObject({ ok: true, version: 1 });
    expect(await sdk.save({ coins: 15 })).toMatchObject({ ok: true, version: 2 });
    expect(await sdk.unlock("first-win")).toBe(true);
    expect(await sdk.unlock("first-win")).toBe(false);
    expect(await sdk.setName("Nova")).toMatchObject({ ok: true, name: "Nova" });
    expect(await sdk.setName("fuckface")).toMatchObject({ ok: false });
    const daily = await sdk.daily();
    expect(daily.seed).toBeGreaterThan(0);

    const other = createServices({ config, fetch: apiFetch(), storage, autoFlush: false });
    expect(await other.load()).toEqual({ coins: 15 });
    expect(other.player.id).toBe(sdk.player.id);
  });

  it("last write wins across devices", async () => {
    const shared = memoryStore();
    const phone = createServices({ config, fetch: apiFetch(), storage: shared, autoFlush: false });
    const tablet = createServices({ config, fetch: apiFetch(), storage: shared, autoFlush: false });
    await phone.ready();
    await tablet.ready();
    expect((await phone.save({ v: "phone" })).version).toBe(1);
    expect(await tablet.save({ v: "tablet" }, "main")).toMatchObject({ ok: true });
    expect(await tablet.save({ v: "tablet-2" }, "main", { force: false })).toMatchObject({ ok: true });
    const strict = await phone.save({ v: "stale" }, "main", { force: false });
    expect(strict.ok).toBe(false);
    expect(strict.conflict).toMatchObject({ data: { v: "tablet-2" } });
  });

  it("batches analytics events and sends them once", async () => {
    const log: string[] = [];
    const sdk = createServices({ config, fetch: apiFetch(log), storage: memoryStore(), autoFlush: false });
    sdk.levelStart(1);
    sdk.levelComplete(1);
    sdk.levelStart(2);
    sdk.levelFail(2);
    sdk.track("coin", 3);
    sdk.track("Bad Name");
    expect(sdk.pendingEvents()).toBe(5);
    sdk.end();
    await sdk.flush();
    expect(log, JSON.stringify(log)).toContain("POST events");
    expect(log.filter((l) => l === "POST events")).toHaveLength(1);
    expect(sdk.pendingQueue()).toBe(0);
    const levels = await db().select().from(playLevelDaily).where(eq(playLevelDaily.gameId, config.game));
    expect(Object.fromEntries(levels.map((l) => [l.level, [l.starts, l.completes, l.fails, l.quits]]))).toEqual({ "1": [1, 1, 0, 0], "2": [1, 0, 1, 1] });
  });

  it("sends the last events with keepalive the moment the page goes away", async () => {
    const calls: { path: string; keepalive?: boolean; body: string }[] = [];
    const real = apiFetch();
    const sdk = createServices({
      config,
      storage: memoryStore(),
      autoFlush: false,
      fetch: (input, init) => {
        calls.push({ path: new URL(input).pathname.split("/").pop()!, keepalive: init?.keepalive, body: String(init?.body ?? "") });
        return real(input, init);
      },
    });
    await sdk.ready();
    await sdk.flush();
    sdk.levelStart(3);
    sdk.end();
    const sent = calls.filter((c) => c.path === "events");
    expect(sent).toHaveLength(1);
    expect(sent[0]!.keepalive).toBe(true);
    expect(JSON.parse(sent[0]!.body).events.map((e: { type: string }) => e.type)).toEqual(["level_start", "session_end"]);
    await new Promise((r) => setTimeout(r, 300));
    const levels = await db().select().from(playLevelDaily).where(eq(playLevelDaily.gameId, config.game));
    expect(levels.find((l) => l.level === "3")).toMatchObject({ starts: 1, quits: 1 });
  });

  it("queues scores while offline and delivers them when the network is back", async () => {
    const down = { offline: true };
    const storage = memoryStore();
    const sdk = createServices({ config, fetch: apiFetch([], down), storage, autoFlush: false });
    const result = await sdk.submitScore(25);
    expect(result).toMatchObject({ accepted: true, queued: true, best: 25 });
    expect(await sdk.leaderboard()).toEqual([]);
    expect(sdk.pendingQueue()).toBe(1);
    down.offline = false;
    await sdk.flush();
    expect(sdk.pendingQueue()).toBe(0);
    expect((await sdk.leaderboard()).map((e) => e.score)).toEqual([25]);
    const restarted = createServices({ config, fetch: apiFetch(), storage, autoFlush: false });
    await restarted.ready();
    expect(restarted.pendingQueue()).toBe(0);
  });

  it("drops scores the server rejects instead of retrying them forever", async () => {
    const sdk = createServices({ config, fetch: apiFetch(), storage: memoryStore(), autoFlush: false });
    const result = await sdk.submitScore(5_000_000);
    expect(result.accepted).toBe(false);
    expect(result.error).toMatch(/between/);
    expect(sdk.pendingQueue()).toBe(0);
  });
});

describe("services sdk without a server (previews)", () => {
  it("works locally: scores, saves, achievements, names and a stable daily seed", async () => {
    const fetch = vi.fn();
    const sdk = createServices({ config: null, fetch, storage: memoryStore(), now: () => Date.parse("2026-12-24T10:00:00Z"), autoFlush: false });
    await sdk.ready();
    expect(sdk.mode).toBe("local");
    await sdk.submitScore(10);
    expect(await sdk.submitScore(30)).toMatchObject({ newBest: true, best: 30, rank: 1 });
    expect((await sdk.leaderboard()).map((e) => e.score)).toEqual([30, 10]);
    await sdk.save({ level: 4 });
    expect(await sdk.load()).toEqual({ level: 4 });
    expect(await sdk.unlock("anything")).toBe(true);
    expect(await sdk.unlock("anything")).toBe(false);
    expect(await sdk.setName("Kit")).toMatchObject({ ok: true, name: "Kit" });
    sdk.levelStart(1);
    sdk.track("jump");
    await sdk.flush();
    const a = await sdk.daily();
    expect(a).toEqual({ date: "2026-12-24", seed: (await sdk.daily()).seed });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("reads the injected config from the page", () => {
    const html = injectServicesMeta("<html><head><title>x</title></head></html>", { api: "https://app.test/api/v1/play", game: "g1", key: "pk_1", platform: "android" });
    const content = /content="([^"]+)"/.exec(html)![1]!.replace(/&quot;/g, '"').replace(/&amp;/g, "&");
    const doc = { querySelector: () => ({ content }) } as unknown as Document;
    expect(readServicesConfig(doc)).toEqual({ api: "https://app.test/api/v1/play", game: "g1", key: "pk_1", platform: "android" });
    expect(readServicesConfig({ querySelector: () => null } as unknown as Document)).toBeNull();
    expect(injectServicesMeta(html, { api: "a", game: "b", key: "c", platform: "web" }).match(/gamesmith-services/g)).toHaveLength(1);
  });
});

describe("names and config", () => {
  it("filters profanity, links and personal details but allows normal names", () => {
    for (const bad of ["FUCK", "f u c k", "sh1t", "b!tch", "a55", "nazi99", "Ass", "kys", "call 5551234567", "me@x.com"]) {
      expect(checkDisplayName(bad).ok, bad).toBe(false);
    }
    for (const good of ["Ada", "Classic Gamer", "Grasshopper", "Scunthorpe FC", "Bass_Hero", "Sussex-7", "Zoë", "Hello World"]) {
      expect(checkDisplayName(good).ok, good).toBe(true);
    }
    expect(isProfane("cocktail")).toBe(false);
  });

  it("validates gamesmith.json", () => {
    expect(parseServicesConfig("{")).toMatchObject({ ok: false });
    expect(parseServicesConfig(JSON.stringify({ boards: [{ id: "a", min: 10, max: 5 }] }))).toMatchObject({ ok: false });
    expect(parseServicesConfig(JSON.stringify({ boards: [{ id: "a" }, { id: "a" }] }))).toMatchObject({ ok: false, error: expect.stringContaining("twice") });
    const ok = parseServicesConfig(JSON.stringify({ services: { boards: [{ id: "time", order: "asc", unit: "seconds", min: 5, max: 600 }] } }));
    expect(ok).toMatchObject({ ok: true, config: { boards: [{ id: "time", order: "asc", unit: "seconds" }], achievements: [] } });
  });
});
