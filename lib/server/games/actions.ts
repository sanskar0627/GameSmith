"use server";

import { refresh } from "next/cache";
import { z } from "zod";

import { isModelId } from "@/lib/ai/models";
import { cleanLine, cleanText } from "@/lib/text";
import { db } from "@/lib/db";
import { ORIENTATIONS, TARGETS, type Orientation, type Target } from "@/lib/games/targets";
import { LIBRARY_FILTERS, LIBRARY_QUERY_MAX, LIBRARY_SORTS, type LibraryPage } from "@/lib/games/library";
import type { GameCard, GameVisibility } from "@/lib/games/types";
import { runBus } from "@/lib/server/agent/queue";
import { latestRunningRun } from "@/lib/server/agent/service";
import { RateLimiter } from "@/lib/server/rate-limit";
import { copyGameFiles } from "@/lib/server/sandbox/service";
import { ensureUser } from "@/lib/server/users";

import { GameNotFoundError } from "./access";
import { BadCursorError, listLibraryPage } from "./library";
import { emptyTrash, purgeGame } from "./trash";
import {
  createGame,
  duplicateGame,
  listVersions,
  PROMPT_MAX,
  renameGame,
  restoreGame,
  setGameModel,
  setGameVisibility,
  softDeleteGame,
  TITLE_MAX,
  toGameCard,
} from "./queries";

export type ActionResult<T = undefined> = { ok: true; data: T } | { ok: false; error: string };

class TooMany extends Error {}
const creates = new RateLimiter({ name: "game-create", limit: 60, windowMs: 10 * 60_000 });
const duplicates = new RateLimiter({ name: "game-duplicate", limit: 20, windowMs: 10 * 60_000 });

async function limit(limiter: RateLimiter, userId: string) {
  if (!(await limiter.take(userId))) throw new TooMany();
}

const gameId = z.string().uuid();
const title = z.string().overwrite(cleanLine).trim().min(1, "Give it a name").max(TITLE_MAX, `Keep it under ${TITLE_MAX} characters`);
const prompt = z.string().overwrite(cleanText).trim().min(1, "Describe your game first").max(PROMPT_MAX, "That prompt is too long");
const visibility = z.enum(["private", "link", "public"]);
const modelId = z.string().refine(isModelId, "That model isn't available");

async function run<T>(label: string, fn: (userId: string) => Promise<T>): Promise<ActionResult<T>> {
  const user = await ensureUser();
  try {
    return { ok: true, data: await fn(user.id) };
  } catch (error) {
    if (error instanceof GameNotFoundError) return { ok: false, error: "That game no longer exists." };
    if (error instanceof TooMany) return { ok: false, error: "That's a lot in a short time. Give it a few minutes." };
    if (error instanceof z.ZodError) return { ok: false, error: error.issues[0]?.message ?? "Invalid input" };
    if (error instanceof BadCursorError) return { ok: false, error: "Couldn't load more games. Reload the page." };
    console.error(`[games] ${label} failed`, error);
    return { ok: false, error: "Something went wrong. Try again." };
  }
}

const platforms = z.object({
  targets: z.array(z.enum(TARGETS)).min(1, "Pick at least one place to play").max(3),
  orientation: z.enum(ORIENTATIONS),
});

export async function createGameAction(
  input: string,
  model?: string,
  where?: { targets: Target[]; orientation: Orientation },
): Promise<ActionResult<{ id: string }>> {
  return run("create", async (userId) => {
    await limit(creates, userId);
    const chosen = model === undefined ? null : modelId.parse(model);
    const game = await createGame(userId, prompt.parse(input), undefined, chosen, where ? platforms.parse(where) : undefined);
    refresh();
    return { id: game.id };
  });
}

export async function renameGameAction(id: string, newTitle: string): Promise<ActionResult<GameCard>> {
  return run("rename", async (userId) => {
    const game = await renameGame(userId, gameId.parse(id), title.parse(newTitle));
    refresh();
    return toGameCard(game);
  });
}

export async function setVisibilityAction(id: string, value: GameVisibility): Promise<ActionResult<GameCard>> {
  return run("visibility", async (userId) => {
    const game = await setGameVisibility(userId, gameId.parse(id), visibility.parse(value));
    refresh();
    return toGameCard(game);
  });
}

export async function deleteGameAction(id: string): Promise<ActionResult> {
  return run("delete", async (userId) => {
    const deleted = await softDeleteGame(userId, gameId.parse(id));
    const running = await latestRunningRun(db(), deleted.id);
    if (running) await runBus().cancel(running.id).catch((error) => console.error("[games] couldn't stop the run", (error as Error)?.message));
    refresh();
    return undefined;
  });
}

export async function restoreGameAction(id: string): Promise<ActionResult<GameCard>> {
  return run("restore", async (userId) => {
    const game = await restoreGame(userId, gameId.parse(id));
    refresh();
    return toGameCard(game);
  });
}

export async function purgeGameAction(id: string): Promise<ActionResult> {
  return run("purge", async (userId) => {
    await purgeGame(userId, gameId.parse(id));
    refresh();
    return undefined;
  });
}

export async function emptyTrashAction(): Promise<ActionResult<{ deleted: number }>> {
  return run("empty trash", async (userId) => {
    const deleted = await emptyTrash(userId);
    refresh();
    return { deleted };
  });
}

export async function duplicateGameAction(id: string): Promise<ActionResult<GameCard>> {
  return run("duplicate", async (userId) => {
    await limit(duplicates, userId);
    const source = gameId.parse(id);
    const game = await duplicateGame(userId, source);
    const versions = await listVersions(game.id);
    await copyGameFiles(source, game.id, versions.flatMap((v) => (v.snapshotKey ? [v.snapshotKey] : [])));
    refresh();
    return toGameCard(game);
  });
}

const libraryQuery = z.object({
  q: z.string().max(LIBRARY_QUERY_MAX),
  status: z.enum(LIBRARY_FILTERS as [string, ...string[]]),
  sort: z.enum(LIBRARY_SORTS as [string, ...string[]]),
});

export async function loadLibraryPageAction(query: unknown, cursor: string): Promise<ActionResult<LibraryPage>> {
  return run("library", async (userId) => {
    const parsed = libraryQuery.parse(query) as Parameters<typeof listLibraryPage>[1];
    const page = await listLibraryPage(userId, parsed, { cursor: z.string().min(1).max(600).parse(cursor) });
    return { games: page.games.map(toGameCard), nextCursor: page.nextCursor };
  });
}

export async function setGameModelAction(id: string, model: string): Promise<ActionResult<{ modelId: string }>> {
  return run("model", async (userId) => {
    await setGameModel(userId, gameId.parse(id), modelId.parse(model));
    return { modelId: model };
  });
}
