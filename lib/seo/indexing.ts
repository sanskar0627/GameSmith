import "server-only";

import { and, desc, eq, isNotNull, isNull } from "drizzle-orm";

import { db } from "@/lib/db";
import { games, users } from "@/lib/db/schema";
import { SHOWCASE_GAMES } from "@/lib/games/mock";

export const INDEXNOW_KEY = "df862e4b97c725bc384f63dee48175cc";

export const PRIVATE_PATHS = [
  "/api/",
  "/g/",
  "/games",
  "/new",
  "/settings",
  "/install/",
  "/design-system",
  "/play/*/b/",
];

export const SHOWCASE_PLAY_IDS = SHOWCASE_GAMES.filter((game) => game.id === "floating-islands").map((game) => game.id);

export type PublicGameEntry = { id: string; title: string; pitch: string; lastModified: Date };

const MAX_PUBLIC_GAMES = 5000;
const QUERY_TIMEOUT_MS = 5000;
const CACHE_TTL_MS = 60 * 60 * 1000;

let cached: { at: number; games: PublicGameEntry[] } | null = null;

async function queryPublicGames(): Promise<PublicGameEntry[]> {
  const rows = await db()
    .select({ id: games.id, title: games.title, pitch: games.pitch, publishedAt: games.publishedAt, updatedAt: games.updatedAt })
    .from(games)
    .innerJoin(users, eq(users.id, games.ownerId))
    .where(
      and(
        eq(games.visibility, "public"),
        isNotNull(games.publishedBuildId),
        isNotNull(games.publishedAt),
        isNull(games.deletedAt),
        isNull(users.deletedAt),
      ),
    )
    .orderBy(desc(games.publishedAt))
    .limit(MAX_PUBLIC_GAMES);
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    pitch: row.pitch,
    lastModified: row.publishedAt ?? row.updatedAt,
  }));
}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timed out")), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export async function listPublicGames(): Promise<PublicGameEntry[]> {
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.games;
  try {
    const list = await withTimeout(queryPublicGames(), QUERY_TIMEOUT_MS);
    cached = { at: Date.now(), games: list };
    return list;
  } catch (error) {
    console.error("[sitemap] public games unavailable", (error as Error)?.message);
    return cached?.games ?? [];
  }
}
