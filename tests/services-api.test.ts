import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const clerk = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("@clerk/nextjs/server", () => ({
  auth: async () => ({ userId: clerk.userId, orgId: null, redirectToSignIn: () => {} }),
  currentUser: async () => null,
}));
vi.mock("next/cache", () => ({ refresh: vi.fn(), revalidatePath: vi.fn() }));

import { POST as achievementsRoute } from "@/app/api/v1/play/[gameId]/achievements/route";
import { GET as dailyRoute } from "@/app/api/v1/play/[gameId]/daily/route";
import { POST as eventsRoute } from "@/app/api/v1/play/[gameId]/events/route";
import { GET as boardRoute } from "@/app/api/v1/play/[gameId]/leaderboards/[board]/route";
import { POST as playerRoute } from "@/app/api/v1/play/[gameId]/player/route";
import { POST as savesRoute } from "@/app/api/v1/play/[gameId]/saves/route";
import { POST as scoresRoute } from "@/app/api/v1/play/[gameId]/scores/route";
import { OPTIONS as sessionPreflight, POST as sessionRoute } from "@/app/api/v1/play/[gameId]/session/route";
import { GET as contentRoute } from "@/app/play/[gameId]/b/[key]/[[...path]]/route";
import { db } from "@/lib/db";
import { gameServices, games, playDaily, playLevelDaily, playPlayers, playSessions } from "@/lib/db/schema";
import { blocksUnsafeCrossOrigin } from "@/lib/server/csrf";
import { playableGame, publishGame, PublishError } from "@/lib/server/games/publish";
import { LocalDiskStorage, setBuildStorageForTests } from "@/lib/server/games/storage";
import { MemoryRateLimitStore, setRateLimitStoreForTests } from "@/lib/server/rate-limit";
import { signSessionToken } from "@/lib/server/play/secrets";
import { ingestEvents, leaderboard, openSession, submitScore } from "@/lib/server/play/service";
import { SandboxClient } from "@/lib/server/sandbox/client";
import { setSandboxClientForTests } from "@/lib/server/sandbox/service";

import { fakeManager, type FakeManager } from "./support/fake-manager";
import { createGame, createUser } from "./support/factories";

const CONFIG = {
  boards: [
    { id: "main", title: "High score", order: "desc", min: 0, max: 100000, maxPerSecond: 100 },
    { id: "speedrun", title: "Fastest", order: "asc", unit: "seconds", min: 3, max: 3600 },
  ],
  achievements: [
    { id: "first-win", title: "First win" },
    { id: "collector", title: "Collector", description: "Grab 100 coins" },
  ],
};

let manager: FakeManager;

beforeEach(() => {
  manager = fakeManager();
  manager.state.files.set("public/gamesmith.json", JSON.stringify(CONFIG));
  setSandboxClientForTests(new SandboxClient("http://manager:4100", "manager-token", manager.fetchImpl));
  setBuildStorageForTests(new LocalDiskStorage(mkdtempSync(path.join(tmpdir(), "services-"))));
  setRateLimitStoreForTests(new MemoryRateLimitStore());
});
afterEach(() => {
  setSandboxClientForTests(null);
  setBuildStorageForTests(null);
  setRateLimitStoreForTests(null);
  clerk.userId = null;
});

async function publishedGame(owner = "user_a") {
  await createUser(owner);
  const game = await createGame(owner, { title: "Sky Dash", currentVersion: 1, status: "ready" });
  await publishGame(owner, game.id);
  const [services] = await db().select().from(gameServices).where(eq(gameServices.gameId, game.id));
  return { gameId: game.id, key: services!.publicKey };
}

type Init = { origin?: string | null; body?: unknown; raw?: string; headers?: Record<string, string> };

function post(url: string, init: Init = {}) {
  const headers: Record<string, string> = { "content-type": "text/plain;charset=UTF-8", ...(init.headers ?? {}) };
  if (init.origin !== null) headers.origin = init.origin ?? "null";
  return new Request(`http://localhost:3000${url}`, { method: "POST", headers, body: init.raw ?? JSON.stringify(init.body ?? {}) });
}

const g = (gameId: string) => ({ params: Promise.resolve({ gameId }) });

async function json(res: Response) {
  return (await res.json()) as Record<string, unknown> & { error?: string };
}

async function session(gameId: string, key: string, deviceId = "device-aaaaaaaaaaaaaaaa", origin = "null") {
  const res = await sessionRoute(post(`/api/v1/play/${gameId}/session`, { origin, body: { key, deviceId } }), g(gameId));
  expect(res.status).toBe(200);
  return json(res) as Promise<{ token: string; player: { id: string; name: string; named: boolean }; config: { boards: { id: string }[] } }>;
}

const nonce = () => `n${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;

describe("publish reads gamesmith.json", () => {
  it("stores the declared boards and achievements and makes a public key", async () => {
    const { gameId, key } = await publishedGame();
    expect(key).toMatch(/^pk_[A-Za-z0-9_-]{24}$/);
    const [row] = await db().select().from(gameServices).where(eq(gameServices.gameId, gameId));
    expect(row!.config.boards.map((b) => b.id)).toEqual(["main", "speedrun"]);
    expect(row!.config.achievements).toHaveLength(2);
  });

  it("refuses to publish an invalid config and says why", async () => {
    await createUser("user_a");
    const game = await createGame("user_a", { currentVersion: 1 });
    manager.state.files.set("public/gamesmith.json", JSON.stringify({ boards: [{ id: "Bad Id" }] }));
    await expect(publishGame("user_a", game.id)).rejects.toBeInstanceOf(PublishError);
    await expect(publishGame("user_a", game.id)).rejects.toThrow(/gamesmith\.json: boards\.0\.id/);
  });

  it("injects the services config into the served index.html and allows the API in CSP", async () => {
    const { gameId, key } = await publishedGame();
    clerk.userId = "user_a";
    const src = (await playableGame(gameId, "user_a"))!.build!.src;
    const m = /^\/play\/([^/]+)\/b\/([^/]+)\/(.*)$/.exec(src)!;
    const res = await contentRoute(new Request(`http://x${src}`), { params: Promise.resolve({ gameId: m[1]!, key: m[2]!, path: [m[3]!] }) });
    const html = await res.text();
    expect(html).toContain('<meta name="gamesmith-services"');
    expect(html).toContain(`&quot;key&quot;:&quot;${key}&quot;`);
    expect(html).toContain("&quot;api&quot;:&quot;http://localhost:3000/api/v1/play&quot;");
    expect(Number(res.headers.get("content-length"))).toBe(Buffer.byteLength(html));
    expect(res.headers.get("content-security-policy")).toContain("connect-src 'self' data: blob: http://localhost:3000/api/v1/play/");
  });
});

describe("origins, CORS and body limits", () => {
  it("allows sandboxed iframes, native apps and no-origin clients, refuses other sites", async () => {
    const { gameId, key } = await publishedGame();
    for (const origin of ["null", "capacitor://localhost", "https://localhost", "http://localhost:3000"]) {
      const res = await sessionRoute(post(`/api/v1/play/${gameId}/session`, { origin, body: { key, deviceId: "device-aaaaaaaaaaaaaaaa" } }), g(gameId));
      expect(res.status, origin).toBe(200);
      expect(res.headers.get("access-control-allow-origin")).toBe(origin);
      expect(res.headers.get("access-control-allow-credentials")).toBeNull();
      expect(res.headers.get("set-cookie")).toBeNull();
    }
    const curl = await sessionRoute(post(`/api/v1/play/${gameId}/session`, { origin: null, body: { key, deviceId: "device-aaaaaaaaaaaaaaaa" } }), g(gameId));
    expect(curl.status).toBe(200);
    expect(curl.headers.get("access-control-allow-origin")).toBeNull();
    const evil = await sessionRoute(post(`/api/v1/play/${gameId}/session`, { origin: "https://evil.example", body: { key, deviceId: "device-aaaaaaaaaaaaaaaa" } }), g(gameId));
    expect(evil.status).toBe(403);
    expect(evil.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("answers preflights for allowed origins only", async () => {
    const ok = await sessionPreflight(new Request("http://localhost:3000/api/v1/play/x/session", { method: "OPTIONS", headers: { origin: "capacitor://localhost" } }), g("x"));
    expect(ok.status).toBe(204);
    expect(ok.headers.get("access-control-allow-headers")).toBe("content-type, authorization");
    const bad = await sessionPreflight(new Request("http://localhost:3000/api/v1/play/x/session", { method: "OPTIONS", headers: { origin: "https://evil.example" } }), g("x"));
    expect(bad.status).toBe(403);
  });

  it("caps request bodies and rejects bad JSON", async () => {
    const { gameId, key } = await publishedGame();
    const { token } = await session(gameId, key);
    const big = await savesRoute(post(`/api/v1/play/${gameId}/saves`, { raw: JSON.stringify({ token, op: "write", slot: "main", version: 0, data: "x".repeat(200_000) }) }), g(gameId));
    expect(big.status).toBe(413);
    const bad = await sessionRoute(post(`/api/v1/play/${gameId}/session`, { raw: "{nope" }), g(gameId));
    expect(bad.status).toBe(400);
  });

  it("keeps the CSRF guard on every other API route", () => {
    const evil = { get: (n: string) => ({ origin: "https://evil.example", host: "localhost:3000" })[n] ?? null };
    expect(blocksUnsafeCrossOrigin("POST", "/api/v1/play/abc/scores", evil, "http://localhost:3000")).toBe(false);
    expect(blocksUnsafeCrossOrigin("POST", "/api/games/abc/publish", evil, "http://localhost:3000")).toBe(true);
    expect(blocksUnsafeCrossOrigin("POST", "/api/v1/players", evil, "http://localhost:3000")).toBe(true);
    expect(blocksUnsafeCrossOrigin("POST", "/api/v1/play", evil, "http://localhost:3000")).toBe(true);
    expect(blocksUnsafeCrossOrigin("POST", "/api/v1/play/%2e%2e/games/x", evil, "http://localhost:3000")).toBe(true);
  });
});

describe("sessions and players", () => {
  it("validates the key and body, and only serves published games", async () => {
    const { gameId, key } = await publishedGame();
    const wrongKey = await sessionRoute(post(`/api/v1/play/${gameId}/session`, { body: { key: "pk_wrong", deviceId: "device-aaaaaaaaaaaaaaaa" } }), g(gameId));
    expect(wrongKey.status).toBe(404);
    const badDevice = await sessionRoute(post(`/api/v1/play/${gameId}/session`, { body: { key, deviceId: "short" } }), g(gameId));
    expect(badDevice.status).toBe(422);
    const notUuid = await sessionRoute(post(`/api/v1/play/nope/session`, { body: { key, deviceId: "device-aaaaaaaaaaaaaaaa" } }), g("nope"));
    expect(notUuid.status).toBe(404);
    await db().update(games).set({ publishedBuildId: null }).where(eq(games.id, gameId));
    const unpublished = await sessionRoute(post(`/api/v1/play/${gameId}/session`, { body: { key, deviceId: "device-aaaaaaaaaaaaaaaa" } }), g(gameId));
    expect(unpublished.status).toBe(404);
  });

  it("keeps one anonymous player per device and never stores the raw device id", async () => {
    const { gameId, key } = await publishedGame();
    const a = await session(gameId, key, "device-aaaaaaaaaaaaaaaa");
    const again = await session(gameId, key, "device-aaaaaaaaaaaaaaaa");
    const b = await session(gameId, key, "device-bbbbbbbbbbbbbbbb");
    expect(again.player.id).toBe(a.player.id);
    expect(b.player.id).not.toBe(a.player.id);
    expect(a.player.name).toMatch(/^Player [0-9A-F]{4}$/);
    expect(a.config.boards.map((x) => x.id)).toEqual(["main", "speedrun"]);
    const rows = await db().select().from(playPlayers).where(eq(playPlayers.gameId, gameId));
    expect(rows).toHaveLength(2);
    expect(JSON.stringify(rows)).not.toContain("device-aaaa");
    const [daily] = await db().select().from(playDaily).where(eq(playDaily.gameId, gameId));
    expect(daily).toMatchObject({ sessions: 3, newPlayers: 2 });
  });

  it("filters display names", async () => {
    const { gameId, key } = await publishedGame();
    const { token } = await session(gameId, key);
    const name = (n: unknown) => playerRoute(post(`/api/v1/play/${gameId}/player`, { body: { token, name: n } }), g(gameId));
    expect((await name("sh1thead")).status).toBe(422);
    expect((await name("x")).status).toBe(422);
    expect((await name("visit www.spam.com")).status).toBe(422);
    const ok = await name("Ada Racer");
    expect(ok.status).toBe(200);
    expect(await json(ok)).toMatchObject({ player: { name: "Ada Racer", named: true } });
    const cleared = await json(await name(null));
    expect(cleared).toMatchObject({ player: { named: false } });
  });

  it("limits how many sessions one network opens", async () => {
    const { gameId, key } = await publishedGame();
    let last = 200;
    for (let i = 0; i < 61; i++) {
      last = (await sessionRoute(post(`/api/v1/play/${gameId}/session`, { body: { key, deviceId: "device-aaaaaaaaaaaaaaaa" } }), g(gameId))).status;
    }
    expect(last).toBe(429);
  });
});

describe("scores and leaderboards", () => {
  it("accepts plausible scores and ranks players", async () => {
    const { gameId, key } = await publishedGame();
    const a = await session(gameId, key, "device-aaaaaaaaaaaaaaaa");
    const b = await session(gameId, key, "device-bbbbbbbbbbbbbbbb");
    const submit = (token: string, score: number, board = "main") =>
      scoresRoute(post(`/api/v1/play/${gameId}/scores`, { body: { token, board, score, nonce: nonce() } }), g(gameId));
    const first = await json(await submit(a.token, 300));
    expect(first).toMatchObject({ accepted: true, best: 300, newBest: true, rank: 1, dailyRank: 1 });
    expect(await json(await submit(b.token, 450))).toMatchObject({ rank: 1 });
    expect(await json(await submit(a.token, 120))).toMatchObject({ best: 300, newBest: false, rank: 2 });
    const res = await boardRoute(new Request(`http://localhost:3000/api/v1/play/${gameId}/leaderboards/main?key=${key}&window=daily`, { headers: { origin: "null" } }), {
      params: Promise.resolve({ gameId, board: "main" }),
    });
    const body = (await res.json()) as { entries: { rank: number; playerId: string; score: number }[] };
    expect(body.entries.map((e) => [e.rank, e.score])).toEqual([[1, 450], [2, 300]]);
    expect(body.entries[1]!.playerId).toBe(a.player.id);
  });

  it("rejects unknown boards, out of bounds and implausible scores, replays and forged tokens", async () => {
    const { gameId, key } = await publishedGame();
    const { token } = await session(gameId, key);
    const submit = (body: Record<string, unknown>, t: string = token) => scoresRoute(post(`/api/v1/play/${gameId}/scores`, { body: { token: t, ...body } }), g(gameId));
    expect((await submit({ board: "nope", score: 1, nonce: nonce() })).status).toBe(404);
    expect((await submit({ board: "main", score: -5, nonce: nonce() })).status).toBe(422);
    expect((await submit({ board: "main", score: 200000, nonce: nonce() })).status).toBe(422);
    const tooFast = await submit({ board: "main", score: 5000, nonce: nonce() });
    expect(tooFast.status).toBe(422);
    expect((await json(tooFast)).error).toMatch(/isn't possible in the time played/);
    expect((await submit({ board: "speedrun", score: 1, nonce: nonce() })).status).toBe(422);
    expect((await submit({ board: "speedrun", score: 120, nonce: nonce() })).status).toBe(422);
    const once = nonce();
    expect((await submit({ board: "main", score: 50, nonce: once })).status).toBe(200);
    expect((await submit({ board: "main", score: 50, nonce: once })).status).toBe(409);
    const forged = `${token.slice(0, -4)}AAAA`;
    expect((await submit({ board: "main", score: 50, nonce: nonce() }, forged)).status).toBe(401);
    const other = await publishedGame("user_b");
    const otherToken = (await session(other.gameId, other.key)).token;
    expect((await submit({ board: "main", score: 50, nonce: nonce() }, otherToken)).status).toBe(401);
    expect((await submit({ board: "main", score: "50", nonce: nonce() })).status).toBe(422);
  });

  it("allows longer sessions to post bigger scores and times", async () => {
    const { gameId, key } = await publishedGame();
    const opened = await openSession(gameId, { key, deviceId: "device-cccccccccccccccc" }, "ip-1", db(), new Date(Date.now() - 120_000));
    const later = new Date();
    expect(await submitScore(gameId, { token: opened.token, body: { board: "main", score: 9000, nonce: nonce() } }, db(), later)).toMatchObject({ accepted: true });
    expect(await submitScore(gameId, { token: opened.token, body: { board: "speedrun", score: 95.5, nonce: nonce() } }, db(), later)).toMatchObject({ best: 95.5 });
  });

  it("rate limits scores per session", async () => {
    const { gameId, key } = await publishedGame();
    const { token } = await session(gameId, key);
    const statuses: number[] = [];
    for (let i = 0; i < 21; i++) {
      statuses.push((await scoresRoute(post(`/api/v1/play/${gameId}/scores`, { body: { token, board: "main", score: 10, nonce: nonce() } }), g(gameId))).status);
    }
    expect(statuses.slice(0, 20).every((s) => s === 200)).toBe(true);
    expect(statuses[20]).toBe(429);
  });

  it("keeps daily, weekly and all-time windows apart, lower is better on ascending boards", async () => {
    const { gameId, key } = await publishedGame();
    const now = new Date("2026-12-24T12:00:00Z");
    const lastWeek = new Date("2026-12-14T12:00:00Z");
    const old = await openSession(gameId, { key, deviceId: "device-oooooooooooooooo" }, "ip", db(), new Date(lastWeek.getTime() - 3_600_000));
    await submitScore(gameId, { token: old.token, body: { board: "speedrun", score: 40, nonce: nonce() } }, db(), lastWeek);
    const fresh = await openSession(gameId, { key, deviceId: "device-ffffffffffffffff" }, "ip", db(), new Date(now.getTime() - 3_600_000));
    await submitScore(gameId, { token: fresh.token, body: { board: "speedrun", score: 55, nonce: nonce() } }, db(), now);
    await submitScore(gameId, { token: fresh.token, body: { board: "speedrun", score: 61, nonce: nonce() } }, db(), now);
    const all = await leaderboard(gameId, { key, board: "speedrun", window: "all", limit: 10 }, db(), now);
    expect(all.entries.map((e) => e.score)).toEqual([40, 55]);
    const daily = await leaderboard(gameId, { key, board: "speedrun", window: "daily", limit: 10 }, db(), now);
    expect(daily.entries.map((e) => e.score)).toEqual([55]);
    const weekly = await leaderboard(gameId, { key, board: "speedrun", window: "weekly", limit: 10 }, db(), now);
    expect(weekly.entries.map((e) => e.score)).toEqual([55]);
  });

  it("refuses tokens that expired", async () => {
    const { gameId, key } = await publishedGame();
    const opened = await session(gameId, key);
    const [s] = await db().select().from(playSessions).where(eq(playSessions.playerId, opened.player.id));
    const stale = signSessionToken({ sid: s!.id, pid: opened.player.id, gid: gameId, iat: Date.now() - 25 * 3_600_000 });
    const res = await scoresRoute(post(`/api/v1/play/${gameId}/scores`, { body: { token: stale, board: "main", score: 1, nonce: nonce() } }), g(gameId));
    expect(res.status).toBe(401);
  });
});

describe("cloud saves", () => {
  it("creates, updates with a version check, and reports conflicts with the current save", async () => {
    const { gameId, key } = await publishedGame();
    const phone = await session(gameId, key, "device-pppppppppppppppp");
    const call = (body: Record<string, unknown>) => savesRoute(post(`/api/v1/play/${gameId}/saves`, { body: { token: phone.token, ...body } }), g(gameId));
    expect(await json(await call({ op: "read", slot: "main" }))).toMatchObject({ data: null, version: 0 });
    expect(await json(await call({ op: "write", slot: "main", data: { level: 2 }, version: 0 }))).toMatchObject({ version: 1 });
    expect(await json(await call({ op: "write", slot: "main", data: { level: 3 }, version: 1 }))).toMatchObject({ version: 2 });
    const stale = await call({ op: "write", slot: "main", data: { level: 1 }, version: 1 });
    expect(stale.status).toBe(409);
    expect(await json(stale)).toMatchObject({ current: { data: { level: 3 }, version: 2 } });
    const dup = await call({ op: "write", slot: "main", data: { level: 9 }, version: 0 });
    expect(dup.status).toBe(409);
    expect(await json(await call({ op: "read", slot: "main" }))).toMatchObject({ data: { level: 3 }, version: 2 });
    expect((await call({ op: "write", slot: "Bad Slot", data: 1, version: 0 })).status).toBe(422);
    expect((await call({ op: "write", slot: "big", data: "x".repeat(70_000), version: 0 })).status).toBe(413);
    for (const slot of ["s2", "s3", "s4", "s5"]) expect((await call({ op: "write", slot, data: 1, version: 0 })).status).toBe(200);
    const sixth = await call({ op: "write", slot: "s6", data: 1, version: 0 });
    expect(sixth.status).toBe(422);
    const laptop = await session(gameId, key, "device-llllllllllllllll");
    const other = await savesRoute(post(`/api/v1/play/${gameId}/saves`, { body: { token: laptop.token, op: "read", slot: "main" } }), g(gameId));
    expect(await json(other)).toMatchObject({ data: null, version: 0 });
  });
});

describe("achievements and daily challenge", () => {
  it("unlocks declared achievements once", async () => {
    const { gameId, key } = await publishedGame();
    const { token } = await session(gameId, key);
    const call = (body: Record<string, unknown>) => achievementsRoute(post(`/api/v1/play/${gameId}/achievements`, { body: { token, ...body } }), g(gameId));
    expect((await call({ op: "unlock", id: "made-up" })).status).toBe(404);
    expect(await json(await call({ op: "unlock", id: "first-win" }))).toMatchObject({ new: true });
    expect(await json(await call({ op: "unlock", id: "first-win" }))).toMatchObject({ new: false });
    const list = (await json(await call({ op: "list" }))) as { achievements: { id: string; unlocked: boolean }[] };
    expect(list.achievements.map((a) => [a.id, a.unlocked])).toEqual([["first-win", true], ["collector", false]]);
  });

  it("gives every player the same seed today, different per game", async () => {
    const a = await publishedGame();
    const b = await publishedGame("user_b");
    const daily = async (gameId: string, key: string) =>
      json(await dailyRoute(new Request(`http://localhost:3000/api/v1/play/${gameId}/daily?key=${key}`), g(gameId)));
    const first = await daily(a.gameId, a.key);
    expect(first.date).toBe(new Date().toISOString().slice(0, 10));
    expect(await daily(a.gameId, a.key)).toEqual(first);
    expect((await daily(b.gameId, b.key)).seed).not.toBe(first.seed);
    expect((await dailyRoute(new Request(`http://localhost:3000/api/v1/play/${a.gameId}/daily?key=pk_x`), g(a.gameId))).status).toBe(404);
  });
});

describe("analytics ingestion", () => {
  it("aggregates level funnels, quits, custom events and session length, once per batch", async () => {
    const { gameId, key } = await publishedGame();
    const start = new Date(Date.now() - 300_000);
    const opened = await openSession(gameId, { key, deviceId: "device-eeeeeeeeeeeeeeee" }, "ip", db(), start);
    const t = start.getTime();
    const batch = {
      batch: "batch-0001",
      events: [
        { type: "level_start", level: 1, at: t + 1000 },
        { type: "level_complete", level: 1, at: t + 60_000 },
        { type: "custom", name: "coin", value: 5, at: t + 61_000 },
        { type: "custom", name: "coin", value: 7, at: t + 62_000 },
        { type: "level_start", level: 2, at: t + 70_000 },
        { type: "level_fail", level: 2, at: t + 100_000 },
      ],
    };
    expect(await ingestEvents(gameId, { token: opened.token, body: batch })).toMatchObject({ accepted: 6, duplicate: false });
    expect(await ingestEvents(gameId, { token: opened.token, body: batch })).toMatchObject({ duplicate: true });
    const res = await eventsRoute(post(`/api/v1/play/${gameId}/events`, { body: { token: opened.token, batch: "batch-0002", events: [{ type: "session_end", at: t + 180_000 }] } }), g(gameId));
    expect(await json(res)).toMatchObject({ ended: true });
    const levels = await db().select().from(playLevelDaily).where(eq(playLevelDaily.gameId, gameId));
    const byLevel = Object.fromEntries(levels.map((l) => [l.level, l]));
    expect(byLevel["1"]).toMatchObject({ starts: 1, completes: 1, fails: 0, quits: 0 });
    expect(byLevel["2"]).toMatchObject({ starts: 1, completes: 0, fails: 1, quits: 1 });
    const [daily] = await db().select().from(playDaily).where(eq(playDaily.gameId, gameId));
    expect(daily).toMatchObject({ sessions: 1, endedSessions: 1, sessionMs: 180_000 });
    const events = await db().execute<{ name: string; count: number; value_sum: number }>(sql`select name, count, value_sum from play_event_daily where game_id = ${gameId}`);
    expect([...events]).toEqual([{ name: "coin", count: 2, value_sum: 12 }]);
    const after = await ingestEvents(gameId, { token: opened.token, body: { batch: "batch-0003", events: [{ type: "level_start", level: 3 }] } });
    expect(after).toMatchObject({ ended: false });
    const [three] = await db().select().from(playLevelDaily).where(sql`${playLevelDaily.gameId} = ${gameId} and ${playLevelDaily.level} = '3'`);
    expect(three).toBeUndefined();
  });

  it("validates events and caps custom event names per day", async () => {
    const { gameId, key } = await publishedGame();
    const { token } = await session(gameId, key);
    const send = (body: Record<string, unknown>) => eventsRoute(post(`/api/v1/play/${gameId}/events`, { body: { token, ...body } }), g(gameId));
    expect((await send({ batch: "batch-a1", events: [{ type: "hack" }] })).status).toBe(422);
    expect((await send({ batch: "batch-a2", events: Array.from({ length: 51 }, () => ({ type: "custom", name: "x" })) })).status).toBe(422);
    expect((await send({ batch: "batch-a3", events: [{ type: "custom", name: "Bad Name" }] })).status).toBe(422);
    for (let i = 0; i < 3; i++) {
      const events = Array.from({ length: 20 }, (_, j) => ({ type: "custom", name: `ev-${i * 20 + j}` }));
      expect((await send({ batch: `batch-b${i}xxxx`, events })).status).toBe(200);
    }
    const [{ names }] = (await db().execute<{ names: number }>(sql`select count(*)::int as names from play_event_daily where game_id = ${gameId}`)) as unknown as [{ names: number }];
    expect(names).toBe(50);
  });
});
