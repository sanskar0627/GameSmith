"use server";

import { z } from "zod";

import { ORIENTATIONS, TARGETS } from "@/lib/games/targets";
import { GameNotFoundError } from "@/lib/server/games/access";
import { ensureUser } from "@/lib/server/users";
import { RateLimiter } from "@/lib/server/rate-limit";
import { PLAY_CATEGORIES, WIZARD_STEPS, type StoreConnectionInfo } from "@/lib/ship/types";

import { BuilderUnavailableError } from "./builder-client";
import { connectAppStore, connectGooglePlay, ConnectionError, removeConnection } from "./connections";
import { startAndroidBuild, startShipTask } from "./jobs";
import {
  bumpVersion,
  markStep,
  saveIdentity,
  saveListing,
  savePlatforms,
  savePrivacy,
  setPlayFirstUpload,
  setStoreStage,
  ShipError,
} from "./projects";
import { regenerateIcon, removeScreenshot } from "./assets";
import { uploadLatestToPlay } from "./releases";
import { assertReady, shipState, type ShipState } from "./state";

/**
 * Ship wizard actions. Each authenticates, validates with zod, and lets the
 * ship modules enforce ownership. Every action returns the fresh ShipState
 * so the wizard re-renders from the server's truth.
 */

export type ShipResult<T = ShipState> = { ok: true; data: T } | { ok: false; error: string; field?: string };

const gameId = z.string().uuid();

async function run<T>(label: string, fn: (userId: string) => Promise<T>): Promise<ShipResult<T>> {
  const user = await ensureUser();
  try {
    return { ok: true, data: await fn(user.id) };
  } catch (error) {
    if (error instanceof GameNotFoundError) return { ok: false, error: "That game no longer exists." };
    if (error instanceof ShipError) return { ok: false, error: error.message, field: error.field };
    if (error instanceof ConnectionError || error instanceof BuilderUnavailableError) return { ok: false, error: error.message };
    if (error instanceof z.ZodError) return { ok: false, error: error.issues[0]?.message ?? "Invalid input", field: error.issues[0]?.path.join(".") };
    console.error(`[ship] ${label} failed`, error);
    return { ok: false, error: "Something went wrong. Try again." };
  }
}

const platformsInput = z.object({
  targets: z.array(z.enum(TARGETS)).min(1, "Pick at least one place to play").max(3),
  orientation: z.enum(ORIENTATIONS),
});

export async function savePlatformsAction(id: string, input: z.input<typeof platformsInput>) {
  return run("platforms", async (userId) => {
    await savePlatforms(userId, gameId.parse(id), platformsInput.parse(input));
    return shipState(userId, id);
  });
}

const identityInput = z.object({
  appName: z.string().max(60),
  packageId: z.string().max(120),
  versionName: z.string().max(20),
  brandColor: z.string().max(7),
});

export async function saveIdentityAction(id: string, input: z.input<typeof identityInput>) {
  return run("identity", async (userId) => {
    await saveIdentity(userId, gameId.parse(id), identityInput.parse(input));
    return shipState(userId, id);
  });
}

export async function bumpVersionAction(id: string, kind: "patch" | "minor" | "major") {
  return run("bump", async (userId) => {
    await bumpVersion(userId, gameId.parse(id), z.enum(["patch", "minor", "major"]).parse(kind));
    return shipState(userId, id);
  });
}

const listingInput = z.object({
  listing: z.object({
    title: z.string().max(200),
    shortDescription: z.string().max(400),
    fullDescription: z.string().max(8000),
    keywords: z.string().max(400),
    category: z.enum(PLAY_CATEGORIES),
    contactEmail: z.string().max(200),
    website: z.string().max(400),
  }),
  contentRating: z.object({
    violence: z.enum(["none", "cartoon", "fantasy", "realistic"]),
    blood: z.boolean(),
    fear: z.enum(["none", "mild", "strong"]),
    language: z.boolean(),
    gambling: z.boolean(),
    userInteraction: z.boolean(),
    purchases: z.boolean(),
    ads: z.boolean(),
    targetsChildren: z.boolean(),
  }),
});

export async function saveListingAction(id: string, input: z.input<typeof listingInput>) {
  return run("listing", async (userId) => {
    await saveListing(userId, gameId.parse(id), listingInput.parse(input));
    return shipState(userId, id);
  });
}

const privacyInput = z.object({
  privacy: z.object({ publisher: z.string().max(200), contactEmail: z.string().max(200), extra: z.string().max(4000) }),
  dataSafety: z.object({
    collectsData: z.boolean(),
    sharesData: z.boolean(),
    localStorageOnly: z.boolean(),
    usesAds: z.boolean(),
    usesAnalytics: z.boolean(),
  }),
});

export async function savePrivacyAction(id: string, input: z.input<typeof privacyInput>) {
  return run("privacy", async (userId) => {
    await savePrivacy(userId, gameId.parse(id), privacyInput.parse(input));
    return shipState(userId, id);
  });
}

export async function markStepAction(id: string, step: string) {
  return run("step", async (userId) => {
    await markStep(userId, gameId.parse(id), z.enum(WIZARD_STEPS).parse(step));
    return shipState(userId, id);
  });
}

export async function refreshShipAction(id: string) {
  return run("refresh", async (userId) => shipState(userId, gameId.parse(id)));
}

export async function regenerateIconAction(id: string) {
  return run("icon", async (userId) => {
    await limited(userId, "task");
    await regenerateIcon(userId, gameId.parse(id));
    return shipState(userId, id);
  });
}

export async function removeScreenshotAction(id: string, key: string) {
  return run("screenshot-remove", async (userId) => {
    await removeScreenshot(userId, gameId.parse(id), z.string().max(300).parse(key));
    return shipState(userId, id);
  });
}

const limiters = {
  build: new RateLimiter({ name: "ship-build", limit: 6, windowMs: 10 * 60_000 }),
  task: new RateLimiter({ name: "ship-task", limit: 20, windowMs: 10 * 60_000 }),
  upload: new RateLimiter({ name: "ship-upload", limit: 10, windowMs: 10 * 60_000 }),
  connect: new RateLimiter({ name: "ship-connect", limit: 10, windowMs: 10 * 60_000 }),
};

async function limited(userId: string, bucket: keyof typeof limiters) {
  if (!(await limiters[bucket].take(userId))) throw new ShipError(409, "That's a lot in a short time. Wait a few minutes and try again.");
}

export async function startAndroidBuildAction(id: string) {
  return run("android-build", async (userId) => {
    await limited(userId, "build");
    await startAndroidBuild(userId, gameId.parse(id));
    return shipState(userId, id);
  });
}

export async function startShipTaskAction(id: string, kind: "playtest" | "screenshots") {
  return run(kind, async (userId) => {
    await limited(userId, "task");
    await startShipTask(userId, gameId.parse(id), z.enum(["playtest", "screenshots"]).parse(kind));
    return shipState(userId, id);
  });
}

export async function setStoreStageAction(id: string, store: "google_play" | "app_store", stage: "none" | "in_review" | "live") {
  return run("stage", async (userId) => {
    await setStoreStage(userId, gameId.parse(id), z.enum(["google_play", "app_store"]).parse(store), z.enum(["none", "in_review", "live"]).parse(stage));
    return shipState(userId, id);
  });
}

export async function setPlayFirstUploadAction(id: string, done: boolean) {
  return run("first-upload", async (userId) => {
    await setPlayFirstUpload(userId, gameId.parse(id), z.boolean().parse(done));
    return shipState(userId, id);
  });
}

export async function uploadToPlayAction(id: string, input: { track: "internal" | "alpha" | "beta" | "production"; releaseNotes?: string }) {
  return run("play-upload", async (userId) => {
    const parsed = z.object({ track: z.enum(["internal", "alpha", "beta", "production"]), releaseNotes: z.string().max(500).optional() }).parse(input);
    await limited(userId, "upload");
    assertReady(await shipState(userId, gameId.parse(id)), "google_play");
    await uploadLatestToPlay(userId, id, parsed);
    return shipState(userId, id);
  });
}

/* --- Store connections (account level; the key is sent once and never comes back) --- */

export async function connectGooglePlayAction(id: string, json: string) {
  return run("connect-play", async (userId) => {
    await limited(userId, "connect");
    const state = await shipState(userId, gameId.parse(id));
    const result = await connectGooglePlay(userId, z.string().min(10).max(20_000).parse(json), state.project.packageIdLocked ? state.project.packageId : null);
    return { state: await shipState(userId, id), appAccess: result.appAccess };
  });
}

export async function connectAppStoreAction(id: string, input: { keyId: string; issuerId: string; privateKey: string }) {
  return run<{ state: ShipState; connection: StoreConnectionInfo }>("connect-asc", async (userId) => {
    await limited(userId, "connect");
    const parsed = z.object({ keyId: z.string().max(40), issuerId: z.string().max(60), privateKey: z.string().max(4000) }).parse(input);
    const connection = await connectAppStore(userId, parsed);
    return { state: await shipState(userId, gameId.parse(id)), connection };
  });
}

export async function removeConnectionAction(id: string, store: "google_play" | "app_store") {
  return run("disconnect", async (userId) => {
    await removeConnection(userId, z.enum(["google_play", "app_store"]).parse(store));
    return shipState(userId, gameId.parse(id));
  });
}
