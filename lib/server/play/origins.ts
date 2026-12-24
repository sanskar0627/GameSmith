import "server-only";

import { eq } from "drizzle-orm";

import { db, type Executor } from "@/lib/db";
import { gameServices } from "@/lib/db/schema";
import { isUuid, requireGameAccessFor } from "@/lib/server/games/access";
import { normalizeAllowedOrigins, originAllowed } from "@/lib/services/origins";

import { newPublicKey } from "./secrets";

const CACHE_MS = 15_000;
const CACHE_LIMIT = 500;
const cache = new Map<string, { origins: string[]; at: number }>();

export class AllowedOriginsError extends Error {
  constructor(
    message: string,
    readonly index: number,
  ) {
    super(message);
    this.name = "AllowedOriginsError";
  }
}

export function clearAllowedOriginsCache() {
  cache.clear();
}

export async function allowedOriginsFor(gameId: string, database: Executor = db()): Promise<string[]> {
  if (!isUuid(gameId)) return [];
  const hit = cache.get(gameId);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.origins;
  const [row] = await database.select({ origins: gameServices.allowedOrigins }).from(gameServices).where(eq(gameServices.gameId, gameId)).limit(1);
  const origins = row?.origins ?? [];
  cache.set(gameId, { origins, at: Date.now() });
  while (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value!);
  return origins;
}

export async function gameAllowsOrigin(gameId: string, origin: string, database: Executor = db()): Promise<boolean> {
  return originAllowed(origin, await allowedOriginsFor(gameId, database));
}

export async function setAllowedOrigins(userId: string, gameId: string, list: readonly string[], database: Executor = db()): Promise<string[]> {
  const game = await requireGameAccessFor(gameId, userId, "write", database);
  const checked = normalizeAllowedOrigins(list);
  if (!checked.ok) throw new AllowedOriginsError(checked.error, checked.index);
  await database
    .insert(gameServices)
    .values({ gameId: game.id, publicKey: newPublicKey(), allowedOrigins: checked.origins })
    .onConflictDoUpdate({ target: gameServices.gameId, set: { allowedOrigins: checked.origins, updatedAt: new Date() } });
  cache.delete(game.id);
  return checked.origins;
}
