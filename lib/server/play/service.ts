import "server-only";

import { randomBytes } from "node:crypto";

import { and, asc, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { z } from "zod";

import { db, type Executor } from "@/lib/db";
import {
  gameServices,
  games,
  playAchievements,
  playBatches,
  playBest,
  playDaily,
  playLevelDaily,
  playPlayerDays,
  playPlayers,
  playSaves,
  playScores,
  playSessions,
} from "@/lib/db/schema";
import { isUuid } from "@/lib/server/games/access";
import { RateLimiter } from "@/lib/server/rate-limit";
import { boardFor, ID_PATTERN, WINDOWS, type LeaderboardWindow, type ServicesConfig } from "@/lib/services/config";
import { checkDisplayName, defaultPlayerName } from "@/lib/services/names";

import { limit, PlayError } from "./http";
import { dailySeed, deviceHash, signSessionToken, SESSION_TTL_MS, utcDay, verifySessionToken, weekStart, type SessionClaims } from "./secrets";

export const MAX_SAVE_BYTES = 64 * 1024;
export const MAX_SAVE_SLOTS = 5;
export const MAX_EVENTS_PER_BATCH = 50;
export const MAX_CUSTOM_EVENT_NAMES = 50;
const MAX_SESSION_MS = 4 * 60 * 60 * 1000;
const PLAUSIBILITY_GRACE_SECONDS = 5;

const limiters = {
  session: new RateLimiter({ name: "play-session", limit: 60, windowMs: 60 * 60_000 }),
  score: new RateLimiter({ name: "play-score", limit: 20, windowMs: 60_000 }),
  save: new RateLimiter({ name: "play-save", limit: 30, windowMs: 60_000 }),
  events: new RateLimiter({ name: "play-events", limit: 60, windowMs: 60_000 }),
  name: new RateLimiter({ name: "play-name", limit: 10, windowMs: 60 * 60_000 }),
  achievement: new RateLimiter({ name: "play-achievement", limit: 60, windowMs: 60_000 }),
};

export function newPublicKey(): string {
  return `pk_${randomBytes(18).toString("base64url")}`;
}

export async function ensureServices(gameId: string, database: Executor = db()): Promise<{ publicKey: string; config: ServicesConfig }> {
  await database.insert(gameServices).values({ gameId, publicKey: newPublicKey() }).onConflictDoNothing({ target: gameServices.gameId });
  const [row] = await database.select().from(gameServices).where(eq(gameServices.gameId, gameId)).limit(1);
  return { publicKey: row!.publicKey, config: row!.config };
}

export async function saveServicesConfig(gameId: string, config: ServicesConfig, database: Executor = db()) {
  await database
    .insert(gameServices)
    .values({ gameId, publicKey: newPublicKey(), config })
    .onConflictDoUpdate({ target: gameServices.gameId, set: { config, updatedAt: new Date() } });
}

type LiveGame = { gameId: string; config: ServicesConfig };

async function liveGameByKey(gameId: string, key: unknown, database: Executor): Promise<LiveGame> {
  if (!isUuid(gameId) || typeof key !== "string" || key.length > 64) throw new PlayError(404, "Game not found.");
  const [row] = await database
    .select({ gameId: games.id, config: gameServices.config })
    .from(games)
    .innerJoin(gameServices, eq(gameServices.gameId, games.id))
    .where(and(eq(games.id, gameId), eq(gameServices.publicKey, key), isNull(games.deletedAt), isNotNull(games.publishedBuildId)))
    .limit(1);
  if (!row) throw new PlayError(404, "Game not found.");
  return row;
}

async function liveGame(gameId: string, database: Executor): Promise<LiveGame> {
  const [row] = await database
    .select({ gameId: games.id, config: gameServices.config })
    .from(games)
    .innerJoin(gameServices, eq(gameServices.gameId, games.id))
    .where(and(eq(games.id, gameId), isNull(games.deletedAt), isNotNull(games.publishedBuildId)))
    .limit(1);
  if (!row) throw new PlayError(404, "Game not found.");
  return row;
}

function claimsFor(gameId: string, token: unknown, now = new Date()): SessionClaims {
  const claims = verifySessionToken(token, now.getTime());
  if (!claims || claims.gid !== gameId) throw new PlayError(401, "Session expired. Start a new one.");
  return claims;
}

const sessionBody = z.object({
  key: z.string().min(1).max(64),
  deviceId: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
  platform: z.enum(["web", "android", "ios"]).default("web"),
});

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new PlayError(422, `Invalid ${issue?.path.join(".") || "request"}: ${issue?.message ?? "check the request"}`);
  }
  return result.data;
}

export type PublicConfig = {
  boards: { id: string; title: string; order: "asc" | "desc"; unit: string }[];
  achievements: { id: string; title: string; description: string }[];
};

export function publicConfig(config: ServicesConfig): PublicConfig {
  const boards = config.boards.length ? config.boards : [boardFor(config, "main")!];
  return {
    boards: boards.map((b) => ({ id: b.id, title: b.title ?? b.id, order: b.order, unit: b.unit })),
    achievements: config.achievements.map((a) => ({ id: a.id, title: a.title, description: a.description ?? "" })),
  };
}

export async function openSession(gameId: string, body: unknown, ip: string, database: Executor = db(), now = new Date()) {
  const input = parse(sessionBody, body);
  await limit(limiters.session, ip, "Too many new sessions from this network. Try again later.");
  const game = await liveGameByKey(gameId, input.key, database);
  const day = utcDay(now);
  return database.transaction(async (tx) => {
    const [player] = await tx
      .insert(playPlayers)
      .values({ gameId, deviceHash: deviceHash(gameId, input.deviceId), firstDay: day })
      .onConflictDoUpdate({ target: [playPlayers.gameId, playPlayers.deviceHash], set: { lastSeenAt: now } })
      .returning({ id: playPlayers.id, displayName: playPlayers.displayName, created: sql<boolean>`xmax = 0` });
    const [session] = await tx.insert(playSessions).values({ gameId, playerId: player!.id, platform: input.platform, startedAt: now }).returning({ id: playSessions.id });
    await tx.insert(playPlayerDays).values({ gameId, day, playerId: player!.id }).onConflictDoNothing();
    const isNew = player!.created ? 1 : 0;
    await tx
      .insert(playDaily)
      .values({ gameId, day, sessions: 1, newPlayers: isNew })
      .onConflictDoUpdate({
        target: [playDaily.gameId, playDaily.day],
        set: { sessions: sql`${playDaily.sessions} + 1`, newPlayers: sql`${playDaily.newPlayers} + ${isNew}` },
      });
    const token = signSessionToken({ sid: session!.id, pid: player!.id, gid: gameId, iat: now.getTime() });
    return {
      token,
      expiresAt: new Date(now.getTime() + SESSION_TTL_MS).toISOString(),
      player: { id: player!.id, name: player!.displayName ?? defaultPlayerName(player!.id), named: Boolean(player!.displayName) },
      config: publicConfig(game.config),
    };
  });
}

const scoreBody = z.object({
  board: z.string().regex(ID_PATTERN).default("main"),
  score: z.number(),
  nonce: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
});

function rankKey(order: "asc" | "desc", score: number) {
  return order === "desc" ? score : -score;
}

function periods(now: Date) {
  return ["all", `d:${utcDay(now)}`, `w:${weekStart(now)}`];
}

function periodFor(window: LeaderboardWindow, now: Date) {
  if (window === "daily") return `d:${utcDay(now)}`;
  if (window === "weekly") return `w:${weekStart(now)}`;
  return "all";
}

async function sessionRow(claims: SessionClaims, database: Executor) {
  const [session] = await database
    .select()
    .from(playSessions)
    .where(and(eq(playSessions.id, claims.sid), eq(playSessions.playerId, claims.pid), eq(playSessions.gameId, claims.gid)))
    .limit(1);
  if (!session) throw new PlayError(401, "Session expired. Start a new one.");
  return session;
}

export function plausible(board: NonNullable<ReturnType<typeof boardFor>>, score: number, elapsedSeconds: number): string | null {
  if (!Number.isFinite(score)) return "Score must be a number.";
  if (score < board.min || score > board.max) return `Score must be between ${board.min} and ${board.max}.`;
  if (board.minSeconds !== undefined && elapsedSeconds + PLAUSIBILITY_GRACE_SECONDS < board.minSeconds) return "Too fast to be real.";
  if (board.maxPerSecond !== undefined) {
    const ceiling = board.min + board.maxPerSecond * (elapsedSeconds + PLAUSIBILITY_GRACE_SECONDS);
    if (score > ceiling) return "That score isn't possible in the time played.";
  }
  if (board.unit !== "points") {
    const seconds = board.unit === "milliseconds" ? score / 1000 : score;
    if (seconds > elapsedSeconds + PLAUSIBILITY_GRACE_SECONDS) return "That time is longer than the session.";
  }
  return null;
}

async function rankOf(gameId: string, board: string, period: string, key: number, achievedAt: Date, database: Executor) {
  const [row] = await database
    .select({ ahead: sql<number>`count(*)::int` })
    .from(playBest)
    .where(
      and(
        eq(playBest.gameId, gameId),
        eq(playBest.board, board),
        eq(playBest.period, period),
        sql`(${playBest.rankKey} > ${key} or (${playBest.rankKey} = ${key} and ${playBest.achievedAt} < ${achievedAt.toISOString()}))`,
      ),
    );
  return (row?.ahead ?? 0) + 1;
}

export async function submitScore(gameId: string, request: { token: unknown; body: unknown }, database: Executor = db(), now = new Date()) {
  const claims = claimsFor(gameId, request.token, now);
  const input = parse(scoreBody, request.body);
  await limit(limiters.score, claims.sid, "Too many scores. Slow down.");
  const game = await liveGame(gameId, database);
  const board = boardFor(game.config, input.board);
  if (!board) throw new PlayError(404, `No leaderboard called "${input.board}".`);
  const session = await sessionRow(claims, database);
  const elapsed = Math.max(0, (now.getTime() - session.startedAt.getTime()) / 1000);
  const problem = plausible(board, input.score, elapsed);
  if (problem) throw new PlayError(422, problem);
  const key = rankKey(board.order, input.score);
  return database.transaction(async (tx) => {
    const inserted = await tx
      .insert(playScores)
      .values({ gameId, board: board.id, playerId: claims.pid, sessionId: claims.sid, score: input.score, nonce: input.nonce, createdAt: now })
      .onConflictDoNothing({ target: [playScores.gameId, playScores.nonce] })
      .returning({ id: playScores.id });
    if (!inserted.length) throw new PlayError(409, "This score was already submitted.");
    for (const period of periods(now)) {
      await tx
        .insert(playBest)
        .values({ gameId, board: board.id, period, playerId: claims.pid, score: input.score, rankKey: key, achievedAt: now })
        .onConflictDoUpdate({
          target: [playBest.gameId, playBest.board, playBest.period, playBest.playerId],
          set: { score: input.score, rankKey: key, achievedAt: now },
          setWhere: sql`${playBest.rankKey} < ${key}`,
        });
    }
    const [best] = await tx
      .select({ score: playBest.score, rankKey: playBest.rankKey, achievedAt: playBest.achievedAt })
      .from(playBest)
      .where(and(eq(playBest.gameId, gameId), eq(playBest.board, board.id), eq(playBest.period, "all"), eq(playBest.playerId, claims.pid)));
    const [daily] = await tx
      .select({ rankKey: playBest.rankKey, achievedAt: playBest.achievedAt })
      .from(playBest)
      .where(and(eq(playBest.gameId, gameId), eq(playBest.board, board.id), eq(playBest.period, `d:${utcDay(now)}`), eq(playBest.playerId, claims.pid)));
    return {
      accepted: true,
      best: best!.score,
      newBest: best!.achievedAt.getTime() === now.getTime(),
      rank: await rankOf(gameId, board.id, "all", best!.rankKey, best!.achievedAt, tx),
      dailyRank: await rankOf(gameId, board.id, `d:${utcDay(now)}`, daily!.rankKey, daily!.achievedAt, tx),
    };
  });
}

export type LeaderboardEntry = { rank: number; playerId: string; name: string; score: number; at: string };

export async function leaderboard(
  gameId: string,
  query: { key: unknown; board: string; window: unknown; limit: unknown },
  database: Executor = db(),
  now = new Date(),
): Promise<{ board: string; window: LeaderboardWindow; entries: LeaderboardEntry[] }> {
  const game = await liveGameByKey(gameId, query.key, database);
  const board = ID_PATTERN.test(query.board) ? boardFor(game.config, query.board) : null;
  if (!board) throw new PlayError(404, `No leaderboard called "${query.board}".`);
  const window = WINDOWS.includes(query.window as LeaderboardWindow) ? (query.window as LeaderboardWindow) : "all";
  const count = Math.min(100, Math.max(1, Number.parseInt(String(query.limit ?? "10"), 10) || 10));
  const rows = await database
    .select({ playerId: playBest.playerId, name: playPlayers.displayName, score: playBest.score, at: playBest.achievedAt })
    .from(playBest)
    .innerJoin(playPlayers, eq(playPlayers.id, playBest.playerId))
    .where(and(eq(playBest.gameId, gameId), eq(playBest.board, board.id), eq(playBest.period, periodFor(window, now))))
    .orderBy(desc(playBest.rankKey), asc(playBest.achievedAt))
    .limit(count);
  return {
    board: board.id,
    window,
    entries: rows.map((r, i) => ({ rank: i + 1, playerId: r.playerId, name: r.name ?? defaultPlayerName(r.playerId), score: r.score, at: r.at.toISOString() })),
  };
}

const jsonValue: z.ZodType<unknown> = z.unknown();
const saveBody = z.discriminatedUnion("op", [
  z.object({ op: z.literal("read"), slot: z.string().regex(ID_PATTERN).default("main") }),
  z.object({ op: z.literal("write"), slot: z.string().regex(ID_PATTERN).default("main"), data: jsonValue, version: z.number().int().min(0) }),
]);

export async function cloudSave(gameId: string, request: { token: unknown; body: unknown }, database: Executor = db()) {
  const claims = claimsFor(gameId, request.token);
  const input = parse(saveBody, request.body);
  await liveGame(gameId, database);
  const slotFilter = and(eq(playSaves.playerId, claims.pid), eq(playSaves.slot, input.slot));
  if (input.op === "read") {
    const [row] = await database.select({ data: playSaves.data, version: playSaves.version, updatedAt: playSaves.updatedAt }).from(playSaves).where(slotFilter);
    return row ? { slot: input.slot, data: row.data, version: row.version, updatedAt: row.updatedAt.toISOString() } : { slot: input.slot, data: null, version: 0, updatedAt: null };
  }
  await limit(limiters.save, claims.pid, "Saving too often. Slow down.");
  if (input.data === undefined) throw new PlayError(422, "Invalid data: send the save data.");
  const text = JSON.stringify(input.data);
  const bytes = Buffer.byteLength(text);
  if (bytes > MAX_SAVE_BYTES) throw new PlayError(413, `Saves are limited to ${MAX_SAVE_BYTES / 1024} KB.`);
  const data = JSON.parse(text) as unknown;
  return database.transaction(async (tx) => {
    if (input.version === 0) {
      const [{ slots }] = (await tx.select({ slots: sql<number>`count(*)::int` }).from(playSaves).where(eq(playSaves.playerId, claims.pid))) as [{ slots: number }];
      const inserted = slots >= MAX_SAVE_SLOTS
        ? []
        : await tx.insert(playSaves).values({ playerId: claims.pid, slot: input.slot, gameId, data, version: 1, bytes }).onConflictDoNothing().returning({ version: playSaves.version, updatedAt: playSaves.updatedAt });
      if (inserted[0]) return { slot: input.slot, version: inserted[0].version, updatedAt: inserted[0].updatedAt.toISOString() };
      if (slots >= MAX_SAVE_SLOTS) {
        const [exists] = await tx.select({ version: playSaves.version }).from(playSaves).where(slotFilter);
        if (!exists) throw new PlayError(422, `Up to ${MAX_SAVE_SLOTS} save slots per player.`);
      }
    } else {
      const [updated] = await tx
        .update(playSaves)
        .set({ data, bytes, version: sql`${playSaves.version} + 1` })
        .where(and(slotFilter, eq(playSaves.version, input.version)))
        .returning({ version: playSaves.version, updatedAt: playSaves.updatedAt });
      if (updated) return { slot: input.slot, version: updated.version, updatedAt: updated.updatedAt.toISOString() };
    }
    const [current] = await tx.select({ data: playSaves.data, version: playSaves.version }).from(playSaves).where(slotFilter);
    throw new PlayError(409, "This save changed on another device.", { current: current ? { data: current.data, version: current.version } : { data: null, version: 0 } });
  });
}

const achievementBody = z.discriminatedUnion("op", [
  z.object({ op: z.literal("list") }),
  z.object({ op: z.literal("unlock"), id: z.string().regex(ID_PATTERN) }),
]);

export async function achievements(gameId: string, request: { token: unknown; body: unknown }, database: Executor = db()) {
  const claims = claimsFor(gameId, request.token);
  const input = parse(achievementBody, request.body);
  const game = await liveGame(gameId, database);
  if (input.op === "unlock") {
    await limit(limiters.achievement, claims.pid);
    if (!game.config.achievements.some((a) => a.id === input.id)) throw new PlayError(404, `No achievement called "${input.id}".`);
    const inserted = await database
      .insert(playAchievements)
      .values({ playerId: claims.pid, achievementId: input.id, gameId })
      .onConflictDoNothing()
      .returning({ at: playAchievements.unlockedAt });
    return { id: input.id, unlocked: true, new: inserted.length > 0 };
  }
  const mine = await database
    .select({ id: playAchievements.achievementId, at: playAchievements.unlockedAt })
    .from(playAchievements)
    .where(eq(playAchievements.playerId, claims.pid));
  const unlocked = new Map(mine.map((m) => [m.id, m.at.toISOString()]));
  return {
    achievements: game.config.achievements.map((a) => ({
      id: a.id,
      title: a.title,
      description: a.description ?? "",
      unlocked: unlocked.has(a.id),
      unlockedAt: unlocked.get(a.id) ?? null,
    })),
  };
}

const playerBody = z.object({ name: z.unknown() });

export async function setPlayerName(gameId: string, request: { token: unknown; body: unknown }, database: Executor = db()) {
  const claims = claimsFor(gameId, request.token);
  const input = parse(playerBody, request.body);
  await limit(limiters.name, claims.pid, "Too many name changes. Try again later.");
  if (input.name === null) {
    await database.update(playPlayers).set({ displayName: null }).where(and(eq(playPlayers.id, claims.pid), eq(playPlayers.gameId, gameId)));
    return { player: { id: claims.pid, name: defaultPlayerName(claims.pid), named: false } };
  }
  const check = checkDisplayName(input.name);
  if (!check.ok) throw new PlayError(422, check.error);
  await database.update(playPlayers).set({ displayName: check.name }).where(and(eq(playPlayers.id, claims.pid), eq(playPlayers.gameId, gameId)));
  return { player: { id: claims.pid, name: check.name, named: true } };
}

export async function dailyChallenge(gameId: string, key: unknown, database: Executor = db(), now = new Date()) {
  await liveGameByKey(gameId, key, database);
  const day = utcDay(now);
  const next = new Date(`${day}T00:00:00Z`).getTime() + 86_400_000;
  return { date: day, seed: dailySeed(gameId, day), endsAt: new Date(next).toISOString() };
}

const levelId = z.union([z.string().regex(/^[A-Za-z0-9 _.:-]{1,40}$/), z.number().int().min(0).max(100_000)]).transform(String);
const eventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("session_end"), at: z.number().optional() }),
  z.object({ type: z.literal("level_start"), level: levelId, at: z.number().optional() }),
  z.object({ type: z.literal("level_complete"), level: levelId, at: z.number().optional() }),
  z.object({ type: z.literal("level_fail"), level: levelId, at: z.number().optional() }),
  z.object({ type: z.literal("custom"), name: z.string().regex(ID_PATTERN), value: z.number().optional(), at: z.number().optional() }),
]);
const eventsBody = z.object({
  batch: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
  events: z.array(eventSchema).min(1).max(MAX_EVENTS_PER_BATCH),
});

type LevelCounts = { starts: number; completes: number; fails: number; quits: number };

export async function ingestEvents(gameId: string, request: { token: unknown; body: unknown }, database: Executor = db(), now = new Date()) {
  const claims = claimsFor(gameId, request.token, now);
  const input = parse(eventsBody, request.body);
  await limit(limiters.events, claims.sid, "Too many events. Slow down.");
  await liveGame(gameId, database);
  return database.transaction(async (tx) => {
    const fresh = await tx.insert(playBatches).values({ gameId, id: `${claims.sid}:${input.batch}` }).onConflictDoNothing().returning({ id: playBatches.id });
    if (!fresh.length) return { accepted: 0, duplicate: true };
    const [session] = await tx.select().from(playSessions).where(and(eq(playSessions.id, claims.sid), eq(playSessions.playerId, claims.pid))).for("update");
    if (!session) throw new PlayError(401, "Session expired. Start a new one.");
    const start = session.startedAt.getTime();
    const dayOf = (at?: number) => utcDay(Math.min(now.getTime(), Math.max(start, at ?? now.getTime())));
    const levels = new Map<string, LevelCounts>();
    const bump = (day: string, level: string, field: keyof LevelCounts) => {
      const key = `${day}\n${level}`;
      const counts = levels.get(key) ?? { starts: 0, completes: 0, fails: 0, quits: 0 };
      counts[field] += 1;
      levels.set(key, counts);
    };
    const custom = new Map<string, { count: number; sum: number }>();
    let level = session.level;
    let levelOpen = session.levelOpen;
    let ended: { at: number; ms: number; day: string } | null = null;
    for (const event of input.events) {
      if (session.endedAt || ended) break;
      const day = dayOf(event.at);
      if (event.type === "level_start") {
        bump(day, event.level, "starts");
        level = event.level;
        levelOpen = true;
      } else if (event.type === "level_complete") {
        bump(day, event.level, "completes");
        if (level === event.level) levelOpen = false;
      } else if (event.type === "level_fail") {
        bump(day, event.level, "fails");
      } else if (event.type === "custom") {
        const key = `${day}\n${event.name}`;
        const c = custom.get(key) ?? { count: 0, sum: 0 };
        c.count += 1;
        c.sum += Number.isFinite(event.value) ? Math.max(-1e9, Math.min(1e9, event.value ?? 0)) : 0;
        custom.set(key, c);
      } else {
        const at = Math.min(now.getTime(), Math.max(start, event.at ?? now.getTime()));
        ended = { at, ms: Math.min(MAX_SESSION_MS, at - start), day: utcDay(start) };
        if (levelOpen && level) bump(day, level, "quits");
        levelOpen = false;
      }
    }
    for (const [key, counts] of levels) {
      const [day, levelName] = key.split("\n") as [string, string];
      await tx
        .insert(playLevelDaily)
        .values({ gameId, day, level: levelName, ...counts })
        .onConflictDoUpdate({
          target: [playLevelDaily.gameId, playLevelDaily.day, playLevelDaily.level],
          set: {
            starts: sql`${playLevelDaily.starts} + ${counts.starts}`,
            completes: sql`${playLevelDaily.completes} + ${counts.completes}`,
            fails: sql`${playLevelDaily.fails} + ${counts.fails}`,
            quits: sql`${playLevelDaily.quits} + ${counts.quits}`,
          },
        });
    }
    for (const [key, c] of custom) {
      const [day, name] = key.split("\n") as [string, string];
      await tx.execute(sql`
        insert into play_event_daily (game_id, day, name, count, value_sum)
        select ${gameId}, ${day}, ${name}, ${c.count}, ${c.sum}
        where exists (select 1 from play_event_daily where game_id = ${gameId} and day = ${day} and name = ${name})
           or (select count(*) from play_event_daily where game_id = ${gameId} and day = ${day}) < ${MAX_CUSTOM_EVENT_NAMES}
        on conflict (game_id, day, name) do update
          set count = play_event_daily.count + excluded.count, value_sum = play_event_daily.value_sum + excluded.value_sum`);
    }
    const finished = ended as { at: number; ms: number; day: string } | null;
    await tx
      .update(playSessions)
      .set({ level, levelOpen, ...(finished ? { endedAt: new Date(finished.at) } : {}) })
      .where(eq(playSessions.id, session.id));
    if (finished) {
      await tx
        .insert(playDaily)
        .values({ gameId, day: finished.day, endedSessions: 1, sessionMs: finished.ms })
        .onConflictDoUpdate({
          target: [playDaily.gameId, playDaily.day],
          set: { endedSessions: sql`${playDaily.endedSessions} + 1`, sessionMs: sql`${playDaily.sessionMs} + ${finished.ms}` },
        });
    }
    return { accepted: input.events.length, duplicate: false, ended: Boolean(finished) };
  }).finally(() => {
    if (Math.random() < 0.01) pruneBatches(3, database).catch(() => {});
  });
}

export async function pruneBatches(olderThanDays = 3, database: Executor = db()) {
  await database.delete(playBatches).where(sql`${playBatches.createdAt} < now() - make_interval(days => ${olderThanDays})`);
}


export async function servicesTarget(gameId: string, appUrl: string, database: Executor = db()) {
  const { publicKey } = await ensureServices(gameId, database);
  return { api: `${new URL(appUrl).origin}/api/v1/play`, game: gameId, key: publicKey };
}
