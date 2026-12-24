"use server";

import { z } from "zod";

import { DISCORD_CLIENT_ID, ITCH_CHANNEL, ITCH_TARGET, TELEGRAM_BOT } from "@/lib/portals/rules";
import type { PortalsState } from "@/lib/portals/types";
import { GameNotFoundError, requireGameAccessFor } from "@/lib/server/games/access";
import { RateLimiter } from "@/lib/server/rate-limit";
import { AllowedOriginsError, setAllowedOrigins } from "@/lib/server/play/origins";
import { ensureUser } from "@/lib/server/users";

import { connectItch, openPortalKey, removePortalConnection } from "./connections";
import { verifyItchKey, type ItchGame } from "./itch";
import { PortalError } from "./package";
import { portalsState, savePortalSettings, uploadToItch } from "./service";

export type PortalResult<T = PortalsState> = { ok: true; data: T } | { ok: false; error: string; field?: string };

const gameId = z.string().uuid();

const limiters = {
  connect: new RateLimiter({ name: "portal-connect", limit: 10, windowMs: 10 * 60_000 }),
  upload: new RateLimiter({ name: "portal-upload", limit: 6, windowMs: 10 * 60_000 }),
  games: new RateLimiter({ name: "portal-games", limit: 30, windowMs: 10 * 60_000 }),
};

async function limited(userId: string, bucket: keyof typeof limiters) {
  if (!(await limiters[bucket].take(userId))) throw new PortalError(429, "That's a lot in a short time. Wait a few minutes and try again.");
}

async function run<T>(label: string, fn: (userId: string) => Promise<T>): Promise<PortalResult<T>> {
  const user = await ensureUser();
  try {
    return { ok: true, data: await fn(user.id) };
  } catch (error) {
    if (error instanceof GameNotFoundError) return { ok: false, error: "That game no longer exists." };
    if (error instanceof PortalError) return { ok: false, error: error.message, field: error.field };
    if (error instanceof z.ZodError) return { ok: false, error: error.issues[0]?.message ?? "Invalid input", field: error.issues[0]?.path.join(".") };
    console.error(`[portals] ${label} failed`, error);
    return { ok: false, error: "Something went wrong. Try again." };
  }
}

const optional = (pattern: RegExp, message: string) =>
  z
    .string()
    .trim()
    .max(160)
    .refine((v) => v === "" || pattern.test(v), message)
    .optional();

const settingsInput = z.object({
  itchTarget: z
    .string()
    .trim()
    .max(160)
    .transform((v) => v.toLowerCase())
    .refine((v) => v === "" || ITCH_TARGET.test(v), "Use the form user/game, like you/my-game.")
    .optional(),
  itchChannel: optional(ITCH_CHANNEL, "Channels use lowercase letters, digits, dots and dashes."),
  discordClientId: optional(DISCORD_CLIENT_ID, "The Application ID is 17 to 20 digits."),
  telegramBot: z
    .string()
    .trim()
    .max(64)
    .transform((v) => v.replace(/^@/, ""))
    .refine((v) => v === "" || TELEGRAM_BOT.test(v), "Bot usernames end in bot, like MyGameBot.")
    .optional(),
});

export async function savePortalSettingsAction(id: string, input: z.input<typeof settingsInput>) {
  return run("settings", async (userId) => {
    const parsed = settingsInput.parse(input);
    await savePortalSettings(userId, gameId.parse(id), parsed);
    return portalsState(userId, id);
  });
}

const originsInput = z.array(z.string().max(300)).max(40);

export async function saveAllowedOriginsAction(id: string, origins: string[]) {
  return run("origins", async (userId) => {
    try {
      await setAllowedOrigins(userId, gameId.parse(id), originsInput.parse(origins));
    } catch (error) {
      if (error instanceof AllowedOriginsError) throw new PortalError(422, error.message, `origins.${error.index}`);
      throw error;
    }
    return portalsState(userId, id);
  });
}

export async function connectItchAction(id: string, key: string) {
  return run<{ state: PortalsState; games: ItchGame[] }>("connect-itch", async (userId) => {
    await requireGameAccessFor(gameId.parse(id), userId, "write");
    await limited(userId, "connect");
    const { profile } = await connectItch(userId, z.string().max(300).parse(key));
    return { state: await portalsState(userId, id), games: profile.games };
  });
}

export async function listItchGamesAction(id: string) {
  return run<ItchGame[]>("itch-games", async (userId) => {
    await requireGameAccessFor(gameId.parse(id), userId, "write");
    await limited(userId, "games");
    const key = await openPortalKey(userId, "itch");
    if (!key) throw new PortalError(422, "Connect your itch.io API key first.", "key");
    const check = await verifyItchKey(key);
    if (!check.ok) throw new PortalError(check.code === "invalid" ? 422 : 503, check.message);
    return check.profile.games;
  });
}

export async function disconnectItchAction(id: string) {
  return run("disconnect-itch", async (userId) => {
    await requireGameAccessFor(gameId.parse(id), userId, "write");
    await removePortalConnection(userId, "itch");
    return portalsState(userId, id);
  });
}

export async function uploadToItchAction(id: string) {
  return run("upload-itch", async (userId) => {
    await requireGameAccessFor(gameId.parse(id), userId, "write");
    await limited(userId, "upload");
    await uploadToItch(userId, id);
    return portalsState(userId, id);
  });
}
