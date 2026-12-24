import "server-only";

import { and, eq, gt, isNull, sql } from "drizzle-orm";

import { db, gameLockConnections, gameLockDb, type Database, type Executor } from "@/lib/db";
import { agentRuns, games, type Game } from "@/lib/db/schema";

import { GameNotFoundError, isUuid } from "./access";

/**
 * Keeps whole-workspace operations (restore a version, save a version,
 * publish) from overlapping with each other or with an agent run.
 *
 * `withGameLock` holds `SELECT ... FOR UPDATE` on the game row for the whole
 * operation. Starting an agent run inserts into agent_runs, whose foreign key
 * takes a KEY SHARE lock on the same row, so a run that starts meanwhile
 * waits until the operation is done instead of editing files under it. A run
 * that is already going makes the operation fail with GameBusyError (409).
 *
 * The transaction stays open while the sandbox works (a production build can
 * take minutes), so it runs on its own small pool (`gameLockDb`), never the
 * main one, and at most that many run at once per process; more are refused
 * with GameBusyError instead of queueing behind them.
 */

/** A run with no heartbeat for this long is dead. lib/server/agent/service.ts uses the same value (STALE_MS). */
export const RUN_STALE_MS = 3 * 60_000;

export class GameBusyError extends Error {
  readonly status = 409;
  constructor(message = "Smith is working on this game right now. Wait for it to finish, or stop it first.") {
    super(message);
    this.name = "GameBusyError";
  }
}

/** A run with a recent heartbeat. Dead runs (no heartbeat) don't count. */
function liveRun(gameId: string) {
  return and(
    eq(agentRuns.gameId, gameId),
    eq(agentRuns.status, "running"),
    gt(agentRuns.heartbeatAt, sql`now() - make_interval(secs => ${RUN_STALE_MS / 1000})`),
  );
}

/** The id of the game's live agent run, if any. Callers must have authorized access. */
export async function liveRunId(gameId: string, database: Executor = db()): Promise<string | null> {
  const [run] = await database.select({ id: agentRuns.id }).from(agentRuns).where(liveRun(gameId)).limit(1);
  return run?.id ?? null;
}

/** For hand edits: refuses while the agent is writing files. */
export async function assertNoLiveRun(gameId: string, database: Executor = db()) {
  if (await liveRunId(gameId, database)) {
    throw new GameBusyError("Smith is editing this game right now. Your changes are kept in the editor; save them when it finishes.");
  }
}

const globalForLocks = globalThis as unknown as { __gsGameLocks?: number };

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
  // Callers pass the app pool by default; long transactions go to the lock pool instead.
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
