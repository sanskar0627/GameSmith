import "server-only";

import { randomBytes } from "node:crypto";

import { and, desc, eq, isNull, ne } from "drizzle-orm";

import { DecryptError, open, seal } from "@/lib/crypto/keyring";
import { db, type Executor } from "@/lib/db";
import { isUniqueViolation } from "@/lib/db/errors";
import { appProjects, games, messages, users, type AppProject, type Game } from "@/lib/db/schema";
import { normalizeTargets, type Orientation, type Target } from "@/lib/games/targets";
import { GameNotFoundError, isUuid, requireGameAccessFor } from "@/lib/server/games/access";
import { keyring } from "@/lib/server/keys";
import { publishedServicesUsage } from "@/lib/server/play/usage";
import { derivedDataSafety } from "@/lib/ship/data-use";
import {
  bumpVersionName,
  isValidPackageId,
  listingProblems,
  MAX_VERSION_CODE,
  packageIdProblem,
  suggestPackageId,
  versionNameProblem,
  type BumpKind,
} from "@/lib/ship/rules";
import {
  WIZARD_STEPS,
  type AppListing,
  type ContentRating,
  type DataSafety,
  type GameCategory,
  type PrivacyPolicy,
  type WizardStep,
} from "@/lib/ship/types";
import type { BriefPart, GameBrief } from "@/lib/workspace/types";

export class ShipError extends Error {
  constructor(
    readonly status: 400 | 404 | 409 | 422 | 429 | 503,
    message: string,
    readonly field?: string,
  ) {
    super(message);
    this.name = "ShipError";
  }
}

export function keystoreContext(ownerId: string, gameId: string) {
  return `gamesmith/upload-keystore/v1|${ownerId}|${gameId}`;
}

export type UploadKeystore = { p12: string; password: string; alias: string };

function latestBrief(rows: { parts: unknown }[]): GameBrief | null {
  for (const row of rows) {
    const parts = (row.parts as BriefPart[] | null) ?? [];
    for (const part of [...parts].reverse()) {
      if (part?.type === "brief" && part.status === "approved") return part.brief;
    }
  }
  return null;
}

const CATEGORY_HINTS: [RegExp, GameCategory][] = [
  [/race|racing|drift|kart|car\b/i, "Racing"],
  [/puzzle|match|block|tile|sudoku/i, "Puzzle"],
  [/shoot|blast|fight|battle|combat|arena/i, "Action"],
  [/explore|quest|adventure|island|dungeon/i, "Adventure"],
  [/farm|build|city|tycoon|sim/i, "Simulation"],
  [/strategy|tower|defen[cs]e|tactic/i, "Strategy"],
  [/ball|golf|soccer|football|basket|sport/i, "Sports"],
  [/word|letter|spell/i, "Word"],
  [/music|rhythm|beat/i, "Music"],
  [/run|jump|dash|tap|endless|arcade/i, "Arcade"],
];

export function guessCategory(text: string): GameCategory {
  return CATEGORY_HINTS.find(([re]) => re.test(text))?.[1] ?? "Casual";
}

const clip = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1).trimEnd()}…`);

export function draftListing(game: Pick<Game, "title" | "pitch">, brief: GameBrief | null, email: string): AppListing {
  const title = clip(brief?.title || game.title, 30);
  const pitch = (brief?.pitch || game.pitch || "").replace(/\s+/g, " ").trim();
  const short = clip(pitch || `${title}, a small game you can finish in a coffee break.`, 80);
  const lines: string[] = [];
  if (pitch) lines.push(pitch);
  if (brief) {
    lines.push("");
    lines.push(`HOW IT PLAYS\n${brief.loop}`);
    if (brief.goal) lines.push(`\nTHE GOAL\n${brief.goal}`);
    if (brief.challenge) lines.push(`\nTHE CHALLENGE\n${brief.challenge}`);
    if (brief.controls?.length) {
      lines.push(`\nCONTROLS\n${brief.controls.map((c) => `• ${c.keys.join(" / ")}: ${c.action}`).join("\n")}`);
    }
    if (brief.world || brief.feel) lines.push(`\n${[brief.world, brief.feel].filter(Boolean).join(" ")}`);
  }
  lines.push("\nPlays offline. No ads, no tracking, no account needed.");
  const keywords = [...new Set(`${title} ${brief?.style ?? ""} ${brief?.world ?? ""} ${pitch}`.toLowerCase().match(/[a-z]{4,}/g) ?? [])]
    .filter((w) => !["with", "your", "that", "this", "from", "they", "have", "into", "game"].includes(w))
    .slice(0, 12)
    .join(",")
    .slice(0, 100);
  return {
    title,
    shortDescription: short,
    fullDescription: clip(lines.join("\n").trim(), 4000),
    keywords,
    category: guessCategory(`${title} ${pitch} ${brief?.loop ?? ""}`),
    contactEmail: email,
    website: "",
    drafted: true,
  };
}

export const DEFAULT_RATING: ContentRating = {
  violence: "none",
  blood: false,
  fear: "none",
  language: false,
  gambling: false,
  userInteraction: false,
  purchases: false,
  ads: false,
  targetsChildren: false,
};

export const DEFAULT_DATA_SAFETY: DataSafety = {
  collectsData: false,
  sharesData: false,
  localStorageOnly: true,
  usesAds: false,
  usesAnalytics: false,
};

async function ownedGame(ownerId: string, gameId: string, database: Executor): Promise<Game> {
  return requireGameAccessFor(gameId, ownerId, "write", database);
}

export async function getOrCreateProject(ownerId: string, gameId: string, database: Executor = db()): Promise<AppProject> {
  const game = await ownedGame(ownerId, gameId, database);
  const [existing] = await database.select().from(appProjects).where(eq(appProjects.gameId, game.id)).limit(1);
  if (existing) {
    if (existing.ownerId !== ownerId) throw new GameNotFoundError();
    return existing;
  }
  const [owner] = await database.select().from(users).where(eq(users.id, ownerId)).limit(1);
  const thread = await database
    .select({ parts: messages.parts })
    .from(messages)
    .where(eq(messages.gameId, game.id))
    .orderBy(desc(messages.createdAt))
    .limit(200);
  const brief = latestBrief(thread);
  const email = owner?.email ?? "";
  const ownerName = owner?.name || email.split("@")[0] || "studio";

  const base = suggestPackageId(ownerName, brief?.title || game.title);
  let packageId = base;
  for (let n = 2; n < 50; n++) {
    const [clash] = await database
      .select({ id: appProjects.gameId })
      .from(appProjects)
      .where(and(eq(appProjects.ownerId, ownerId), eq(appProjects.packageId, packageId)))
      .limit(1);
    if (!clash) break;
    packageId = `${base}${n}`;
  }

  const [created] = await database
    .insert(appProjects)
    .values({
      gameId: game.id,
      ownerId,
      appName: clip(brief?.title || game.title, 30),
      packageId,
      listing: draftListing(game, brief, email),
      contentRating: DEFAULT_RATING,
      privacy: { publisher: owner?.name || "", contactEmail: email, extra: "", updatedAt: null },
      dataSafety: derivedDataSafety(await publishedServicesUsage(game, database), DEFAULT_DATA_SAFETY),
      privacySlug: randomBytes(12).toString("base64url"),
    })
    .onConflictDoNothing({ target: appProjects.gameId })
    .returning();
  if (created) return created;
  const [row] = await database.select().from(appProjects).where(eq(appProjects.gameId, game.id)).limit(1);
  if (!row || row.ownerId !== ownerId) throw new GameNotFoundError();
  return row;
}

async function updateProject(ownerId: string, gameId: string, set: Partial<typeof appProjects.$inferInsert>, database: Executor) {
  if (!isUuid(gameId)) throw new GameNotFoundError();
  await getOrCreateProject(ownerId, gameId, database);
  try {
    const [row] = await database
      .update(appProjects)
      .set(set)
      .where(and(eq(appProjects.gameId, gameId), eq(appProjects.ownerId, ownerId)))
      .returning();
    if (!row) throw new GameNotFoundError();
    return row;
  } catch (error) {
    if (isUniqueViolation(error, "app_projects_owner_package_uq")) {
      throw new ShipError(409, "Another of your games already uses this app id. Pick a different one.", "packageId");
    }
    throw error;
  }
}

function withStep(project: AppProject, step: WizardStep): WizardStep[] {
  const set = new Set([...(project.completedSteps as WizardStep[]), step]);
  return WIZARD_STEPS.filter((s) => set.has(s));
}

export async function savePlatforms(
  ownerId: string,
  gameId: string,
  input: { targets: Target[]; orientation: Orientation },
  database: Executor = db(),
) {
  const project = await getOrCreateProject(ownerId, gameId, database);
  const targets = normalizeTargets(input.targets);
  const [game] = await database
    .update(games)
    .set({ targets, orientation: input.orientation })
    .where(and(eq(games.id, gameId), eq(games.ownerId, ownerId), isNull(games.deletedAt)))
    .returning();
  if (!game) throw new GameNotFoundError();
  await updateProject(ownerId, gameId, { completedSteps: withStep(project, "platforms") }, database);
  return { targets: game.targets, orientation: game.orientation };
}

export async function saveIdentity(
  ownerId: string,
  gameId: string,
  input: { appName: string; packageId: string; versionName: string; brandColor: string },
  database: Executor = db(),
) {
  const project = await getOrCreateProject(ownerId, gameId, database);
  const appName = input.appName.trim().replace(/\s+/g, " ");
  if (!appName || appName.length > 30) throw new ShipError(400, "Use 1 to 30 characters for the app name.", "appName");
  const packageId = input.packageId.trim();
  const idProblem = packageIdProblem(packageId);
  if (idProblem) throw new ShipError(400, idProblem, "packageId");
  if (project.lastBuiltCode > 0 && packageId !== project.packageId) {
    throw new ShipError(409, "The app id can't change after the first build. Stores tie your listing to it.", "packageId");
  }
  const versionProblem = versionNameProblem(input.versionName);
  if (versionProblem) throw new ShipError(400, versionProblem, "versionName");
  if (!/^#[0-9a-fA-F]{6}$/.test(input.brandColor)) throw new ShipError(400, "Pick a color.", "brandColor");
  const [clash] = await database
    .select({ id: appProjects.gameId })
    .from(appProjects)
    .where(and(eq(appProjects.ownerId, ownerId), eq(appProjects.packageId, packageId), ne(appProjects.gameId, gameId)))
    .limit(1);
  if (clash) throw new ShipError(409, "Another of your games already uses this app id. Pick a different one.", "packageId");
  return updateProject(
    ownerId,
    gameId,
    { appName, packageId, versionName: input.versionName.trim(), brandColor: input.brandColor.toLowerCase(), completedSteps: withStep(project, "identity") },
    database,
  );
}

export async function bumpVersion(ownerId: string, gameId: string, kind: BumpKind, database: Executor = db()) {
  const project = await getOrCreateProject(ownerId, gameId, database);
  const versionCode = Math.min(MAX_VERSION_CODE, Math.max(project.versionCode, project.lastBuiltCode) + 1);
  return updateProject(ownerId, gameId, { versionName: bumpVersionName(project.versionName, kind), versionCode }, database);
}

export async function saveListing(
  ownerId: string,
  gameId: string,
  input: { listing: Omit<AppListing, "drafted">; contentRating: ContentRating },
  database: Executor = db(),
) {
  const project = await getOrCreateProject(ownerId, gameId, database);
  const listing: AppListing = {
    ...input.listing,
    title: input.listing.title.trim(),
    shortDescription: input.listing.shortDescription.trim(),
    fullDescription: input.listing.fullDescription.trim(),
    keywords: input.listing.keywords.trim(),
    contactEmail: input.listing.contactEmail.trim(),
    website: input.listing.website.trim(),
    drafted:
      project.listing.drafted &&
      project.listing.fullDescription.trim() === input.listing.fullDescription.trim() &&
      project.listing.shortDescription.trim() === input.listing.shortDescription.trim(),
  };
  const problems = listingProblems(listing);
  const first = Object.entries(problems)[0];
  if (first) throw new ShipError(400, first[1]!, first[0]);
  return updateProject(ownerId, gameId, { listing, contentRating: input.contentRating, completedSteps: withStep(project, "listing") }, database);
}

export async function savePrivacy(
  ownerId: string,
  gameId: string,
  input: { privacy: Omit<PrivacyPolicy, "updatedAt">; dataSafety: DataSafety },
  database: Executor = db(),
) {
  const project = await getOrCreateProject(ownerId, gameId, database);
  const email = input.privacy.contactEmail.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ShipError(400, "Add a contact email for privacy questions.", "contactEmail");
  if (input.privacy.extra.length > 4000) throw new ShipError(400, "Keep your extra text under 4,000 characters.", "extra");
  const privacy: PrivacyPolicy = {
    publisher: input.privacy.publisher.trim().slice(0, 120),
    contactEmail: email,
    extra: input.privacy.extra.trim(),
    updatedAt: new Date().toISOString(),
  };
  const game = await ownedGame(ownerId, gameId, database);
  const usage = await publishedServicesUsage(game, database);
  const dataSafety: DataSafety = {
    collectsData: input.dataSafety.collectsData,
    sharesData: input.dataSafety.sharesData,
    localStorageOnly: input.dataSafety.localStorageOnly,
    usesAds: input.dataSafety.usesAds,
    usesAnalytics: input.dataSafety.usesAnalytics,
    services: usage,
  };
  return updateProject(ownerId, gameId, { privacy, dataSafety, completedSteps: withStep(project, "privacy") }, database);
}

export async function markStep(ownerId: string, gameId: string, step: WizardStep, database: Executor = db()) {
  const project = await getOrCreateProject(ownerId, gameId, database);
  return updateProject(ownerId, gameId, { completedSteps: withStep(project, step) }, database);
}

export async function setStoreStage(
  ownerId: string,
  gameId: string,
  store: "google_play" | "app_store",
  stage: "none" | "in_review" | "live",
  database: Executor = db(),
) {
  return updateProject(ownerId, gameId, store === "google_play" ? { playStage: stage } : { appStoreStage: stage }, database);
}

export async function setPlayFirstUpload(ownerId: string, gameId: string, done: boolean, database: Executor = db()) {
  return updateProject(ownerId, gameId, { playFirstUploadDone: done }, database);
}

export async function storeKeystore(
  ownerId: string,
  gameId: string,
  keystore: UploadKeystore & { sha256: string | null },
  database: Executor = db(),
) {
  const sealed = seal(keyring(), JSON.stringify({ p12: keystore.p12, password: keystore.password, alias: keystore.alias }), keystoreContext(ownerId, gameId));
  const [row] = await database
    .update(appProjects)
    .set({
      keystoreCiphertext: sealed.ciphertext,
      keystoreIv: sealed.iv,
      keystoreTag: sealed.tag,
      keystoreKeyVersion: sealed.keyVersion,
      keystoreSha256: keystore.sha256,
    })
    .where(and(eq(appProjects.gameId, gameId), eq(appProjects.ownerId, ownerId), isNull(appProjects.keystoreCiphertext)))
    .returning();
  return row ?? null;
}

export function openKeystore(project: AppProject): UploadKeystore | null {
  if (!project.keystoreCiphertext || !project.keystoreIv || !project.keystoreTag || project.keystoreKeyVersion == null) return null;
  try {
    const json = open(
      keyring(),
      { ciphertext: project.keystoreCiphertext, iv: project.keystoreIv, tag: project.keystoreTag, keyVersion: project.keystoreKeyVersion },
      keystoreContext(project.ownerId, project.gameId),
    );
    return JSON.parse(json) as UploadKeystore;
  } catch (error) {
    if (error instanceof DecryptError) throw new ShipError(422, "The upload key can't be decrypted. Restore it from your backup.");
    throw error;
  }
}

export async function keystoreBackup(ownerId: string, gameId: string, database: Executor = db()) {
  const project = await getOrCreateProject(ownerId, gameId, database);
  const keystore = openKeystore(project);
  if (!keystore) throw new ShipError(404, "There is no upload key yet. It's created with the first Android build.");
  await database
    .update(appProjects)
    .set({ keystoreBackedUpAt: new Date() })
    .where(and(eq(appProjects.gameId, gameId), eq(appProjects.ownerId, ownerId)));
  return { project, keystore };
}

export { publishedBuildFor } from "@/lib/server/games/publish";

export { isValidPackageId };
