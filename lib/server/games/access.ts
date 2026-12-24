import "server-only";

import { and, eq, isNull } from "drizzle-orm";

import { db, type Executor } from "@/lib/db";
import { games, type Game } from "@/lib/db/schema";

export type GameIntent = "read" | "write";

export class GameNotFoundError extends Error {
  readonly status = 404;
  constructor() {
    super("Game not found");
    this.name = "GameNotFoundError";
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID.test(value);
}

export function canAccessGame(
  game: Pick<Game, "ownerId" | "visibility" | "deletedAt">,
  viewerId: string | null,
  intent: GameIntent,
): boolean {
  if (game.deletedAt) return false;
  const isOwner = viewerId !== null && game.ownerId === viewerId;
  if (intent === "write") return isOwner;
  return isOwner || game.visibility === "link" || game.visibility === "public";
}

export async function requireGameAccessFor(
  gameId: string,
  viewerId: string | null,
  intent: GameIntent,
  database: Executor = db(),
): Promise<Game> {
  if (!isUuid(gameId)) throw new GameNotFoundError();
  const [game] = await database
    .select()
    .from(games)
    .where(and(eq(games.id, gameId), isNull(games.deletedAt)))
    .limit(1);
  if (!game || !canAccessGame(game, viewerId, intent)) throw new GameNotFoundError();
  return game;
}

export async function requireGameAccess(gameId: string, intent: GameIntent): Promise<Game> {
  const { auth } = await import("@clerk/nextjs/server");
  const { userId } = await auth();
  return requireGameAccessFor(gameId, userId ?? null, intent);
}
