import "server-only";

import { and, eq, gt, isNull, sql } from "drizzle-orm";

import { db, gameLockConnections, gameLockDb, type Database, type Executor } from "@/lib/db";
import { agentRuns, games, type Game } from "@/lib/db/schema";

import { GameNotFoundError, isUuid } from "./access";

export const RUN_STALE_MS = 3 * 60_000;

export function gameLockWaitMs(): number {
  const n = Number(process.env.GAME_LOCK_WAIT_MS);
  return Number.isInteger(n) && n > 0 ? n : 5_000;
}

const LOCK_NOT_AVAILABLE = "55P03";

function isLockTimeout(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; current && depth < 5; depth++) {
    const e = current as { code?: unknown; cause?: unknown };
    if (e.code === LOCK_NOT_AVAILABLE) return true;
    current = e.cause;
  }
  return false;
}

export async function lockGameRowBriefly<T>(tx: Executor, lock: () => Promise<T>): Promise<T> {
  await tx.execute(sql`select set_config('lock_timeout', ${`${gameLockWaitMs()}ms`}, true)`);
  try {
    return await lock();
  } catch (error) {
    if (isLockTimeout(error)) throw new GameBusyError("This game is busy saving, restoring or publishing. Try again in a moment.", "locked");
    throw error;
  } finally {
    await tx.execute(sql`select set_config('lock_timeout', '0', true)`).catch(() => null);
  }
}

export class GameBusyError extends Error {
  readonly status = 409;
  constructor(
    message = "Smith is working on this game right now. Wait for it to finish, or stop it first.",
    readonly code: "busy" | "locked" = "busy",
  ) {
    super(message);
    this.name = "GameBusyError";
  }
}

function liveRun(gameId: string) {
  return and(
    eq(agentRuns.gameId, gameId),
    eq(agentRuns.status, "running"),
    gt(agentRuns.heartbeatAt, sql`now() - make_interval(secs => ${RUN_STALE_MS / 1000})`),
  );
}

export async function liveRunId(gameId: string, database: Executor = db()): Promise<string | null> {
  const [run] = await database.select({ id: agentRuns.id }).from(agentRuns).where(liveRun(gameId)).limit(1);
  return run?.id ?? null;
}

export async function assertNoLiveRun(gameId: string, database: Executor = db()) {
  if (await liveRunId(gameId, database)) {
    throw new GameBusyError("Smith is editing this game right now. Your changes are kept in the editor; save them when it finishes.");
  }
}

const globalForLocks = globalThis as unknown as { __gsGameLocks?: number; __gsEditLocks?: number };

export async function withGameEditLock<T>(
  userId: string,
  gameId: string,
  fn: (tx: Executor, game: Game) => Promise<T>,
  database: Executor = db(),
): Promise<T> {
  if (!isUuid(gameId)) throw new GameNotFoundError();
  const deadline = Date.now() + gameLockWaitMs();
  while ((globalForLocks.__gsEditLocks ?? 0) >= gameEditSlots()) {
    if (Date.now() >= deadline) throw new GameBusyError("Lots of edits are being saved right now. Try again in a moment.", "locked");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  globalForLocks.__gsEditLocks = (globalForLocks.__gsEditLocks ?? 0) + 1;
  try {
    return await editLocked(userId, gameId, fn, database as Database);
  } finally {
    globalForLocks.__gsEditLocks = Math.max(0, (globalForLocks.__gsEditLocks ?? 1) - 1);
  }
}

export function gameEditSlots(): number {
  const n = Number(process.env.GAME_EDIT_SLOTS);
  return Number.isInteger(n) && n > 0 ? n : 5;
}

function editLocked<T>(userId: string, gameId: string, fn: (tx: Executor, game: Game) => Promise<T>, database: Database): Promise<T> {
  return database.transaction(async (tx) => {
    const [game] = await lockGameRowBriefly(tx, () =>
      tx
        .select()
        .from(games)
        .where(and(eq(games.id, gameId), eq(games.ownerId, userId), isNull(games.deletedAt)))
        .for("share"),
    );
    if (!game) throw new GameNotFoundError();
    await assertNoLiveRun(game.id, tx);
    return fn(tx, game);
  });
}


export async function withGameLock<T>(
  userId: string,
  gameId: string,
  fn: (tx: Executor, game: Game) => Promise<T>,
  database: Database = db(),
): Promise<T> {
  if (!isUuid(gameId)) throw new GameNotFoundError();
  const active = globalForLocks.__gsGameLocks ?? 0;
  if (active >= gameLockConnections()) {
    throw new GameBusyError("Lots of games are building right now. Try again in a minute.");
  }
  globalForLocks.__gsGameLocks = active + 1;
  const pool = database === db() ? gameLockDb() : database;
  try {
    return await locked(pool, userId, gameId, fn);
  } finally {
    globalForLocks.__gsGameLocks = Math.max(0, (globalForLocks.__gsGameLocks ?? 1) - 1);
  }
}

function locked<T>(database: Database, userId: string, gameId: string, fn: (tx: Executor, game: Game) => Promise<T>): Promise<T> {
  return database.transaction(async (tx) => {
    const [game] = await tx
      .select()
      .from(games)
      .where(and(eq(games.id, gameId), eq(games.ownerId, userId), isNull(games.deletedAt)))
      .for("update");
    if (!game) throw new GameNotFoundError();
    if (await liveRunId(game.id, tx)) throw new GameBusyError();
    return fn(tx, game);
  });
}
