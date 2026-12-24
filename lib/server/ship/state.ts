import "server-only";

import { serverEnv } from "@/lib/env";
import { db, type Executor } from "@/lib/db";
import type { AppProject, NativeBuild, StoreRelease } from "@/lib/db/schema";
import { normalizeTargets, type Orientation, type Target } from "@/lib/games/targets";
import { requireGameAccessFor } from "@/lib/server/games/access";
import { blockingProblems, checklist, storeStatus } from "@/lib/ship/rules";
import type {
  AppListing,
  ChecklistItem,
  ContentRating,
  DataSafety,
  MobilePlaytestResult,
  NativeBuildInfo,
  PrivacyPolicy,
  ScreenshotAsset,
  ShipActivity,
  StoreConnectionInfo,
  StoreKind,
  StoreReleaseInfo,
  StoreStatus,
  WizardStep,
} from "@/lib/ship/types";

import { publishedServicesUsage, refreshUnreviewedDataSafety } from "@/lib/server/play/usage";
import { sameUsage, type ServicesUsage } from "@/lib/services/usage";
import { dataItems, dataSafetyWarnings, derivedDataSafety, type DataItem, type DataSafetyWarning } from "@/lib/ship/data-use";

import { builderConfigured } from "./builder-client";
import { listConnections } from "./connections";
import { chromePath, listNativeBuilds, sweepStaleBuilds } from "./jobs";
import { getOrCreateProject, publishedBuildFor, ShipError } from "./projects";
import { listReleases } from "./releases";

/**
 * Everything the ship page shows, in one client-safe object. No storage
 * keys, no keystore, no credentials: art is referenced by owner-only URLs.
 */
export type ShipState = {
  gameId: string;
  gameTitle: string;
  targets: Target[];
  orientation: Orientation;
  currentVersion: number;
  published: { version: number; bytes: number; publishedAt: string | null } | null;
  project: {
    appName: string;
    packageId: string;
    packageIdLocked: boolean;
    versionName: string;
    versionCode: number;
    lastBuiltCode: number;
    brandColor: string;
    listing: AppListing;
    contentRating: ContentRating;
    privacy: PrivacyPolicy;
    dataSafety: DataSafety;
    completedSteps: WizardStep[];
    iconUrl: string | null;
    iconSource: "generated" | "uploaded" | null;
    screenshots: (Omit<ScreenshotAsset, "key"> & { id: string; url: string })[];
    featureGraphicUrl: string;
    hasKeystore: boolean;
    keystoreSha256: string | null;
    keystoreBackedUpAt: string | null;
    playFirstUploadDone: boolean;
    playtest: MobilePlaytestResult | null;
    activity: ShipActivity | null;
  };
  dataUse: { detected: ServicesUsage | null; items: DataItem[]; warnings: DataSafetyWarning[]; derived: DataSafety };
  privacyUrl: string;
  supportUrl: string;
  builds: NativeBuildInfo[];
  releases: StoreReleaseInfo[];
  connections: StoreConnectionInfo[];
  stores: Record<StoreKind, { status: StoreStatus; checklist: ChecklistItem[]; blocking: number }>;
  capabilities: { androidBuilds: boolean; playtest: boolean };
};

export function appUrl(): string {
  return serverEnv().NEXT_PUBLIC_APP_URL.replace(/\/$/, "");
}

export const assetUrl = (gameId: string, key: string) => `/api/games/${gameId}/ship/assets?key=${encodeURIComponent(key)}`;

export function buildInfo(build: NativeBuild): NativeBuildInfo {
  const report = (build.report ?? null) as NativeBuildInfo["report"];
  return {
    id: build.id,
    status: build.status,
    phase: build.phase,
    versionName: build.versionName,
    versionCode: build.versionCode,
    gameVersion: build.gameVersion,
    error: build.error,
    aabBytes: build.aabBytes,
    apkBytes: build.apkBytes,
    createdAt: build.createdAt.toISOString(),
    finishedAt: build.finishedAt?.toISOString() ?? null,
    installUrl: build.status === "succeeded" && build.installToken ? `${appUrl()}/install/${build.installToken}` : null,
    report: report
      ? {
          targetSdk: report.targetSdk,
          minSdk: report.minSdk,
          // AndroidX declares an app-private permission for its own receivers; it isn't a user-facing permission.
          permissions: report.permissions?.filter((p) => !p.startsWith(`${build.packageId}.`)), hasIndexHtml: report.hasIndexHtml, signer: report.signer }
      : null,
  };
}

function releaseInfo(r: StoreRelease): StoreReleaseInfo {
  return {
    id: r.id,
    store: r.store,
    track: r.track,
    versionCode: r.versionCode,
    status: r.status,
    releaseStatus: r.releaseStatus,
    error: r.error,
    createdAt: r.createdAt.toISOString(),
  };
}

export async function shipState(ownerId: string, gameId: string, database: Executor = db()): Promise<ShipState> {
  const game = await requireGameAccessFor(gameId, ownerId, "write", database);
  let project: AppProject = await getOrCreateProject(ownerId, gameId, database);
  const detected = await publishedServicesUsage(game, database);
  if (detected && !project.privacy.updatedAt && !sameUsage(project.dataSafety.services ?? null, detected)) {
    await refreshUnreviewedDataSafety(game.id, detected, database);
    project = await getOrCreateProject(ownerId, gameId, database);
  }
  const warnings = dataSafetyWarnings(project.dataSafety, detected);
  await sweepStaleBuilds(database);
  const [published, builds, releases, connections] = await Promise.all([
    publishedBuildFor(game, database),
    listNativeBuilds(ownerId, gameId, 10, database),
    listReleases(ownerId, gameId, database),
    listConnections(ownerId, database),
  ]);
  const targets = normalizeTargets(game.targets);
  const buildInfos = builds.map(buildInfo);
  const latestSucceeded = buildInfos.find((b) => b.status === "succeeded") ?? null;
  const building = buildInfos.some((b) => b.status === "queued" || b.status === "building");
  const playtestAvailable = Boolean(chromePath());

  const stores = {} as ShipState["stores"];
  for (const store of ["google_play", "app_store"] as const) {
    const items = checklist({
      store,
      targets,
      orientation: game.orientation,
      completedSteps: project.completedSteps as WizardStep[],
      published: published ? { version: published.version, bytes: published.bytes } : null,
      currentVersion: game.currentVersion,
      project: {
        appName: project.appName,
        packageId: project.packageId,
        versionName: project.versionName,
        versionCode: project.versionCode,
        lastBuiltCode: project.lastBuiltCode,
        listing: project.listing,
        hasIcon: true, // Always available: generated on demand from gameplay or the emblem.
        screenshots: project.screenshots,
        hasPrivacyContact: Boolean(project.privacy.contactEmail),
        keystoreBackedUp: Boolean(project.keystoreBackedUpAt),
      },
      playtest: project.mobilePlaytest ?? null,
      latestBuild: store === "google_play" ? latestSucceeded : null,
      dataWarnings: warnings.map((w) => w.message),
    }).map((item) =>
      // Without Chrome on this server the playtest can't block: say so, and point at the phone test.
      !playtestAvailable && (item.id === "playtest" || item.id === "console") && !item.ok
        ? { ...item, blocking: false, hint: "Automatic playtests aren't set up on this server. Install the test build on your phone and play it start to finish." }
        : item,
    );
    const uploaded = store === "google_play" && releases.some((r) => r.store === "google_play" && r.status === "uploaded");
    const stage = store === "google_play" ? project.playStage : project.appStoreStage;
    stores[store] = {
      status: storeStatus({ stage, building: store === "google_play" && building, hasBuild: store === "google_play" ? Boolean(latestSucceeded) : false, uploaded }),
      checklist: items,
      blocking: blockingProblems(items).length,
    };
  }

  const base = appUrl();
  return {
    gameId,
    gameTitle: game.title,
    targets,
    orientation: game.orientation,
    currentVersion: game.currentVersion,
    published: published ? { version: published.version, bytes: published.bytes, publishedAt: game.publishedAt?.toISOString() ?? null } : null,
    project: {
      appName: project.appName,
      packageId: project.packageId,
      packageIdLocked: project.lastBuiltCode > 0,
      versionName: project.versionName,
      versionCode: project.versionCode,
      lastBuiltCode: project.lastBuiltCode,
      brandColor: project.brandColor,
      listing: project.listing,
      contentRating: project.contentRating,
      privacy: project.privacy,
      dataSafety: project.dataSafety,
      completedSteps: project.completedSteps as WizardStep[],
      iconUrl: `/api/games/${gameId}/ship/icon?v=${encodeURIComponent(project.iconKey ?? "new")}`,
      iconSource: project.iconSource ?? null,
      screenshots: project.screenshots.map((s) => ({ id: s.key, device: s.device, width: s.width, height: s.height, source: s.source, url: assetUrl(gameId, s.key) })),
      featureGraphicUrl: `/api/games/${gameId}/ship/feature-graphic?v=${project.screenshots.length}`,
      hasKeystore: Boolean(project.keystoreCiphertext),
      keystoreSha256: project.keystoreSha256,
      keystoreBackedUpAt: project.keystoreBackedUpAt?.toISOString() ?? null,
      playFirstUploadDone: project.playFirstUploadDone,
      playtest: project.mobilePlaytest ?? null,
      activity: project.activity ?? null,
    },
    dataUse: { detected, items: dataItems(detected), warnings, derived: derivedDataSafety(detected, project.dataSafety) },
    privacyUrl: `${base}/legal/${project.privacySlug}`,
    supportUrl: `${base}/legal/${project.privacySlug}#support`,
    builds: buildInfos,
    releases: releases.map(releaseInfo),
    connections,
    stores,
    capabilities: { androidBuilds: builderConfigured(), playtest: playtestAvailable },
  };
}

/** Refuses an upload while the store's checklist has blocking problems (same list the owner sees). */
export function assertReady(state: ShipState, store: StoreKind) {
  const blocking = state.stores[store].checklist.filter((i) => i.blocking && !i.ok);
  if (blocking.length) throw new ShipError(422, `Not ready yet: ${blocking.map((i) => i.label.toLowerCase()).join("; ")}.`);
}
