import "server-only";

import { and, desc, eq, inArray, isNotNull, lt, sql } from "drizzle-orm";

import { db, type Executor } from "@/lib/db";
import { games, type Game } from "@/lib/db/schema";
import { TRASH_DAYS, type TrashedGame } from "@/lib/games/trash";

import { GameNotFoundError, isUuid } from "./access";
import { toGameCard } from "./queries";
import { buildStorage } from "./storage";

export const TRASH_LIST_MAX = 200;
const PURGE_BATCH = 100;

export function toTrashedGame(game: Game): TrashedGame {
  return { ...toGameCard(game), deletedAt: (game.deletedAt ?? game.updatedAt).toISOString() };
}

const trashedBy = (ownerId: string) => and(eq(games.ownerId, ownerId), isNotNull(games.deletedAt));

export async function listTrash(ownerId: string, database: Executor = db()): Promise<Game[]> {
  return database
    .select()
    .from(games)
    .where(trashedBy(ownerId))
    .orderBy(desc(games.deletedAt), desc(games.id))
    .limit(TRASH_LIST_MAX);
}

export async function trashCount(ownerId: string, database: Executor = db()): Promise<number> {
  const [row] = await database.select({ n: sql<number>`count(*)::int` }).from(games).where(trashedBy(ownerId));
  return row?.n ?? 0;
}

export async function removeGameFiles(gameIds: string[]) {
  const storage = buildStorage();
  await Promise.all(
    gameIds.flatMap((id) =>
      [id, `assets/${id}`, `ship/${id}`].map((prefix) =>
        storage.deletePrefix(prefix).catch((error) => console.error("[trash] couldn't remove files", prefix, (error as Error)?.message)),
      ),
    ),
  );
}

export async function purgeGame(ownerId: string, gameId: string, database: Executor = db()): Promise<{ id: string }> {
  if (!isUuid(gameId)) throw new GameNotFoundError();
  const [row] = await database
    .delete(games)
    .where(and(eq(games.id, gameId), trashedBy(ownerId)))
    .returning({ id: games.id });
  if (!row) throw new GameNotFoundError();
  await removeGameFiles([row.id]);
  return row;
}

export async function emptyTrash(ownerId: string, database: Executor = db()): Promise<number> {
  const rows = await database.delete(games).where(trashedBy(ownerId)).returning({ id: games.id });
  await removeGameFiles(rows.map((r) => r.id));
  return rows.length;
}

export async function purgeExpiredGames(
  options: { ownerId?: string; now?: Date } = {},
  database: Executor = db(),
): Promise<number> {
  const cutoff = new Date((options.now ?? new Date()).getTime() - TRASH_DAYS * 86_400_000);
  const expired = and(
    isNotNull(games.deletedAt),
    lt(games.deletedAt, cutoff),
    options.ownerId ? eq(games.ownerId, options.ownerId) : undefined,
  );
  let total = 0;
  for (;;) {
    const batch = database.select({ id: games.id }).from(games).where(expired).limit(PURGE_BATCH);
    const rows = await database.delete(games).where(and(inArray(games.id, batch), expired)).returning({ id: games.id });
    await removeGameFiles(rows.map((r) => r.id));
    total += rows.length;
    if (rows.length < PURGE_BATCH) return total;
  }
}
