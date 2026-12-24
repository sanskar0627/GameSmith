import "server-only";

import { and, desc, eq } from "drizzle-orm";

import { db, type Executor } from "@/lib/db";
import { nativeBuilds, storeReleases } from "@/lib/db/schema";
import { requireGameAccessFor } from "@/lib/server/games/access";
import { buildStorage } from "@/lib/server/games/storage";

import { openConnection } from "./connections";
import { PlayError, uploadBundle, type PlayTrack } from "./google-play";
import { getOrCreateProject, ShipError } from "./projects";

/**
 * Sends the latest successful Android build to a Google Play track. The
 * checklist's blocking items are checked by the caller (state.ts) so the
 * owner sees the same list the server enforces.
 */
export async function uploadLatestToPlay(
  ownerId: string,
  gameId: string,
  input: { track: PlayTrack; releaseNotes?: string },
  deps: { fetch?: typeof fetch; database?: Executor } = {},
) {
  const database = deps.database ?? db();
  await requireGameAccessFor(gameId, ownerId, "write", database);
  const project = await getOrCreateProject(ownerId, gameId, database);
  if (!project.playFirstUploadDone) {
    throw new ShipError(409, "Upload the first build by hand in the Play Console (Google requires it), then tick that step here.");
  }
  const sa = await openConnection(ownerId, "google_play", database);
  if (!sa) throw new ShipError(409, "Connect your Google Play account first.");
  const [build] = await database
    .select()
    .from(nativeBuilds)
    .where(and(eq(nativeBuilds.gameId, gameId), eq(nativeBuilds.ownerId, ownerId), eq(nativeBuilds.status, "succeeded")))
    .orderBy(desc(nativeBuilds.createdAt))
    .limit(1);
  if (!build?.aabKey) throw new ShipError(409, "Build the Android app first.");
  if (build.packageId !== project.packageId) throw new ShipError(409, "The app id changed since the last build. Build again.");
  const [already] = await database
    .select({ id: storeReleases.id })
    .from(storeReleases)
    .where(and(eq(storeReleases.gameId, gameId), eq(storeReleases.versionCode, build.versionCode), eq(storeReleases.status, "uploaded")))
    .limit(1);
  if (already) throw new ShipError(409, `Build ${build.versionCode} is already on Google Play. Make a new build to upload again.`);
  const aab = await buildStorage().get(build.aabKey);
  if (!aab) throw new ShipError(409, "The build files are gone. Build again.");

  const [release] = await database
    .insert(storeReleases)
    .values({ gameId, nativeBuildId: build.id, store: "google_play", track: input.track, versionCode: build.versionCode })
    .returning();
  try {
    const result = await uploadBundle({
      sa,
      packageName: build.packageId,
      aab: Buffer.from(aab),
      track: input.track,
      releaseName: `${build.versionName} (${build.versionCode})`,
      releaseNotes: input.releaseNotes,
      fetch: deps.fetch,
    });
    const [row] = await database
      .update(storeReleases)
      .set({ status: "uploaded", releaseStatus: result.releaseStatus, finishedAt: new Date() })
      .where(eq(storeReleases.id, release.id))
      .returning();
    return row;
  } catch (error) {
    const message = error instanceof PlayError ? error.message : "The upload failed. Try again.";
    if (!(error instanceof PlayError)) console.error("[ship] play upload failed", error);
    await database.update(storeReleases).set({ status: "failed", error: message, finishedAt: new Date() }).where(eq(storeReleases.id, release.id));
    throw new ShipError(422, message);
  }
}

export async function listReleases(ownerId: string, gameId: string, database: Executor = db()) {
  await requireGameAccessFor(gameId, ownerId, "write", database);
  return database.select().from(storeReleases).where(eq(storeReleases.gameId, gameId)).orderBy(desc(storeReleases.createdAt)).limit(20);
}
