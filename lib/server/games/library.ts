import "server-only";

import { and, asc, desc, eq, ilike, isNull, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";

import { db, type Executor } from "@/lib/db";
import { games, type Game } from "@/lib/db/schema";
import { LIBRARY_PAGE_SIZE, type LibraryCounts, type LibraryQuery } from "@/lib/games/library";

const cursorSchema = z.object({ k: z.string().max(200), id: z.string().uuid() });
type Cursor = z.infer<typeof cursorSchema>;

export class BadCursorError extends Error {}

export function encodeCursor(cursor: Cursor): string {
  return Buffer.from(JSON.stringify(cursor)).toString("base64url");
}

export function decodeCursor(value: string): Cursor {
  try {
    return cursorSchema.parse(JSON.parse(Buffer.from(value, "base64url").toString("utf8")));
  } catch {
    throw new BadCursorError("Bad cursor");
  }
}

export function likePattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

function sortKey(sort: LibraryQuery["sort"]): SQL<string> {
  if (sort === "name") return sql<string>`lower(${games.title})`;
  return sql<string>`${sort === "created" ? games.createdAt : games.updatedAt}::text`;
}

function afterCursor(sort: LibraryQuery["sort"], cursor: Cursor): SQL {
  if (sort === "name") return sql`(lower(${games.title}), ${games.id}) > (${cursor.k}, ${cursor.id}::uuid)`;
  const column = sort === "created" ? games.createdAt : games.updatedAt;
  return sql`(${column}, ${games.id}) < (${cursor.k}::timestamptz, ${cursor.id}::uuid)`;
}

function ordering(sort: LibraryQuery["sort"]): SQL[] {
  if (sort === "name") return [asc(sql`lower(${games.title})`), asc(games.id)];
  const column = sort === "created" ? games.createdAt : games.updatedAt;
  return [desc(column), desc(games.id)];
}

export async function listLibraryPage(
  ownerId: string,
  query: LibraryQuery,
  options: { cursor?: string | null; limit?: number } = {},
  database: Executor = db(),
): Promise<{ games: Game[]; nextCursor: string | null }> {
  const limit = Math.min(Math.max(1, options.limit ?? LIBRARY_PAGE_SIZE), 100);
  const filters: (SQL | undefined)[] = [eq(games.ownerId, ownerId), isNull(games.deletedAt)];
  if (query.status !== "all") filters.push(eq(games.status, query.status));
  if (query.q) {
    const pattern = likePattern(query.q);
    filters.push(or(ilike(games.title, pattern), ilike(games.pitch, pattern), ilike(games.genre, pattern)));
  }
  if (options.cursor) filters.push(afterCursor(query.sort, decodeCursor(options.cursor)));
  const rows = await database
    .select({ game: games, key: sortKey(query.sort) })
    .from(games)
    .where(and(...filters))
    .orderBy(...ordering(query.sort))
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    games: page.map((r) => r.game),
    nextCursor: rows.length > limit && last ? encodeCursor({ k: last.key, id: last.game.id }) : null,
  };
}

export async function libraryCounts(ownerId: string, database: Executor = db()): Promise<LibraryCounts> {
  const rows = await database
    .select({ status: games.status, n: sql<number>`count(*)::int` })
    .from(games)
    .where(and(eq(games.ownerId, ownerId), isNull(games.deletedAt)))
    .groupBy(games.status);
  const counts: LibraryCounts = { all: 0, ready: 0, building: 0, error: 0, draft: 0 };
  for (const row of rows) {
    counts[row.status] = row.n;
    counts.all += row.n;
  }
  return counts;
}
