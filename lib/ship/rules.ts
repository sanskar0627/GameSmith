/**
 * Pure rules for shipping: identifiers, versions, screenshot sizes and the
 * pre-flight checklist. Client safe and unit tested (tests/ship-rules.test.ts).
 */
import type { Orientation, Target } from "@/lib/games/targets";

import type {
  AppListing,
  ChecklistItem,
  MobilePlaytestResult,
  NativeBuildInfo,
  ScreenshotAsset,
  ScreenshotDevice,
  StoreKind,
  StoreStatus,
  WizardStep,
} from "./types";

/* --- Package / bundle ids ---------------------------------------------- */

// Java keywords and literals can't be package segments (Android rejects them).
const JAVA_RESERVED = new Set(
  (
    "abstract assert boolean break byte case catch char class const continue default do double else enum extends final " +
    "finally float for goto if implements import instanceof int interface long native new package private protected public " +
    "return short static strictfp super switch synchronized this throw throws transient try void volatile while true false null var record yield"
  ).split(" "),
);

/** Prefixes the stores refuse or that would impersonate someone else. */
const FORBIDDEN_PREFIXES = ["com.example.", "com.android.", "android.", "com.google.", "com.apple.", "com.gamesmith."];

export const PACKAGE_ID_MAX = 100;

/**
 * Validates an app id that works as both an Android application id and an
 * iOS bundle id: lowercase letters and digits, 2+ dot-separated segments,
 * each starting with a letter. (Underscores are valid on Android but not in
 * iOS bundle ids, and hyphens the other way round, so neither is allowed.)
 * Returns an error message, or null when valid.
 */
export function packageIdProblem(value: string): string | null {
  const id = value.trim();
  if (!id) return "Choose an app id, like com.yourname.skyrunner.";
  if (id.length > PACKAGE_ID_MAX) return `Keep it under ${PACKAGE_ID_MAX} characters.`;
  if (/[A-Z]/.test(id)) return "Use lowercase letters only.";
  if (!/^[a-z0-9.]+$/.test(id)) return "Use only lowercase letters, numbers and dots.";
  const parts = id.split(".");
  if (parts.length < 2) return "Use at least two parts separated by dots, like com.yourname.game.";
  if (parts.some((p) => p.length === 0)) return "Remove the empty part between two dots.";
  if (parts.some((p) => !/^[a-z]/.test(p))) return "Each part must start with a letter.";
  const reserved = parts.find((p) => JAVA_RESERVED.has(p));
  if (reserved) return `"${reserved}" is a reserved word on Android. Pick another part.`;
  if (FORBIDDEN_PREFIXES.some((p) => `${id}.`.startsWith(p))) return "That prefix belongs to someone else. Use your own name or domain.";
  return null;
}

export function isValidPackageId(value: string): boolean {
  return packageIdProblem(value) === null;
}

/** A suggestion like com.<owner>.<game> from free text. Always valid (falls back to safe parts). */
export function suggestPackageId(owner: string, title: string): string {
  const clean = (s: string, fallback: string) => {
    let part = s
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]/g, "")
      .slice(0, 30);
    if (!/^[a-z]/.test(part)) part = fallback + part;
    if (JAVA_RESERVED.has(part)) part = `${part}game`;
    return part.slice(0, 30) || fallback;
  };
  const id = `com.${clean(owner, "studio")}.${clean(title, "game")}`;
  return isValidPackageId(id) ? id : "com.mystudio.mygame";
}

/* --- Versions ----------------------------------------------------------- */

/** iOS CFBundleShortVersionString: up to three period-separated integers. Android accepts the same. */
export function versionNameProblem(value: string): string | null {
  if (!/^\d{1,4}(\.\d{1,4}){0,2}$/.test(value.trim())) return "Use a version like 1.0 or 1.2.3.";
  return null;
}

export type BumpKind = "patch" | "minor" | "major";

export function bumpVersionName(value: string, kind: BumpKind = "patch"): string {
  const parts = (versionNameProblem(value) ? "1.0.0" : value.trim()).split(".").map(Number);
  while (parts.length < 3) parts.push(0);
  const [major, minor, patch] = parts;
  if (kind === "major") return `${major + 1}.0.0`;
  if (kind === "minor") return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

/** Google Play's largest allowed versionCode. */
export const MAX_VERSION_CODE = 2_100_000_000;

/** The build number the next native build will use: never reused, never lower. */
export function nextVersionCode(project: { versionCode: number; lastBuiltCode: number }): number {
  return Math.min(MAX_VERSION_CODE, Math.max(project.versionCode, project.lastBuiltCode + 1));
}

/* --- Listing limits ----------------------------------------------------- */

export const LISTING_LIMITS = {
  title: 30,
  shortDescription: 80,
  fullDescription: 4000,
  keywords: 100,
} as const;

export function listingProblems(listing: AppListing): Partial<Record<keyof AppListing, string>> {
  const problems: Partial<Record<keyof AppListing, string>> = {};
  if (!listing.title.trim()) problems.title = "Add a title.";
  else if (listing.title.length > LISTING_LIMITS.title) problems.title = `Keep it to ${LISTING_LIMITS.title} characters.`;
  if (!listing.shortDescription.trim()) problems.shortDescription = "Add a one-line description.";
  else if (listing.shortDescription.length > LISTING_LIMITS.shortDescription) problems.shortDescription = `Keep it to ${LISTING_LIMITS.shortDescription} characters.`;
  if (listing.fullDescription.trim().length < 80) problems.fullDescription = "Write at least a couple of sentences (80+ characters).";
  else if (listing.fullDescription.length > LISTING_LIMITS.fullDescription) problems.fullDescription = `Keep it to ${LISTING_LIMITS.fullDescription} characters.`;
  if (listing.keywords.length > LISTING_LIMITS.keywords) problems.keywords = `Keep keywords to ${LISTING_LIMITS.keywords} characters.`;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(listing.contactEmail.trim())) problems.contactEmail = "Add an email players can reach you at.";
  if (listing.website && !/^https:\/\/[^\s]+\.[^\s]+$/.test(listing.website.trim())) problems.website = "Use a full https:// address, or leave it empty.";
  return problems;
}

/* --- Screenshots -------------------------------------------------------- */

export type ScreenshotSpec = {
  device: ScreenshotDevice;
  label: string;
  store: StoreKind;
  /** CSS viewport in portrait, and the device scale factor that gives the required pixels. */
  viewport: { width: number; height: number };
  scale: number;
  required: boolean;
};

/**
 * Sizes we capture. Play: phone 9:16 at 1080x1920, tablet 9:16 at 1440x2560
 * (sides 1080 to 7680). App Store: iPhone with Dynamic Island 1179x2556 and
 * iPad 13-inch 2064x2752 (required when the app runs on iPad). Landscape
 * games swap width and height.
 */
export const SCREENSHOT_SPECS: ScreenshotSpec[] = [
  { device: "phone", label: "Android phone", store: "google_play", viewport: { width: 360, height: 640 }, scale: 3, required: true },
  { device: "tablet", label: "Android tablet", store: "google_play", viewport: { width: 720, height: 1280 }, scale: 2, required: false },
  { device: "iphone", label: "iPhone", store: "app_store", viewport: { width: 393, height: 852 }, scale: 3, required: true },
  { device: "ipad", label: "iPad 13-inch", store: "app_store", viewport: { width: 1032, height: 1376 }, scale: 2, required: true },
];

export function screenshotViewport(spec: ScreenshotSpec, orientation: Orientation) {
  const { width, height } = spec.viewport;
  return orientation === "landscape" ? { width: height, height: width } : { width, height };
}

/** How many of each we want: Play needs 2 to 8 phone shots; 3+ landscape 1080p makes a game eligible for recommendations. */
export const SCREENSHOTS_PER_DEVICE = 3;

/* --- Checklist ---------------------------------------------------------- */

export type ChecklistInput = {
  store: StoreKind;
  targets: Target[];
  orientation: Orientation;
  completedSteps: WizardStep[];
  published: { version: number; bytes: number } | null;
  currentVersion: number;
  project: {
    appName: string;
    packageId: string;
    versionName: string;
    versionCode: number;
    lastBuiltCode: number;
    listing: AppListing;
    hasIcon: boolean;
    screenshots: ScreenshotAsset[];
    hasPrivacyContact: boolean;
    keystoreBackedUp: boolean;
  };
  playtest: MobilePlaytestResult | null;
  latestBuild: NativeBuildInfo | null;
  dataWarnings?: string[];
};

/** Play's minimum target API level for new apps and updates (since 2026-08-31). */
export const PLAY_MIN_TARGET_SDK = 36;
/** Bytes: Play's compressed download limit for the base module is 200 MB; warn well before. */
export const BUNDLE_LIMIT = 200 * 1024 * 1024;
export const BUNDLE_WARN = 50 * 1024 * 1024;

export function checklist(input: ChecklistInput): ChecklistItem[] {
  const { store, project, playtest, latestBuild, published } = input;
  const items: ChecklistItem[] = [];
  const add = (item: ChecklistItem) => items.push(item);
  const done = (step: WizardStep) => input.completedSteps.includes(step);
  const shots = (device: ScreenshotDevice) => project.screenshots.filter((s) => s.device === device).length;
  const targetWanted = store === "google_play" ? input.targets.includes("android") : input.targets.includes("ios");

  add({
    id: "target",
    label: store === "google_play" ? "Android is one of this game's platforms" : "iPhone and iPad is one of this game's platforms",
    ok: targetWanted,
    blocking: false,
    hint: "Turn it on in Platforms so Smith designs touch controls for it.",
    step: "platforms",
  });
  add({
    id: "published",
    label: "The web version is published",
    ok: Boolean(published),
    blocking: true,
    hint: "Apps are made from the published build. Publish from Share first.",
    step: "build",
  });
  if (published && published.version < input.currentVersion) {
    add({
      id: "published-latest",
      label: "The published build is the latest version",
      ok: false,
      blocking: false,
      hint: `v${input.currentVersion} isn't published yet; the app would ship v${published.version}.`,
      step: "build",
    });
  }
  add({
    id: "identity",
    label: "App name and app id are set",
    ok: Boolean(project.appName.trim()) && isValidPackageId(project.packageId),
    blocking: true,
    step: "identity",
  });
  add({
    id: "version",
    label: "Build number is higher than the last build",
    ok: project.versionCode > project.lastBuiltCode && !versionNameProblem(project.versionName),
    blocking: true,
    hint: "Stores refuse a build number they've already seen. Bump the version.",
    step: "identity",
  });
  add({ id: "orientation", label: `Orientation is set (${input.orientation})`, ok: true, blocking: false, step: "platforms" });
  add({ id: "icon", label: "App icon (all sizes) is ready", ok: project.hasIcon, blocking: true, step: "art" });

  if (store === "google_play") {
    const phone = shots("phone");
    add({ id: "screens-phone", label: "At least 2 phone screenshots", ok: phone >= 2, blocking: true, step: "art" });
    add({ id: "screens-tablet", label: "Tablet screenshots (needed to be featured on tablets)", ok: shots("tablet") >= 2, blocking: false, step: "art" });
  } else {
    add({ id: "screens-iphone", label: "iPhone screenshots (1179 x 2556)", ok: shots("iphone") >= 1, blocking: true, step: "art" });
    add({ id: "screens-ipad", label: "iPad 13-inch screenshots (2064 x 2752)", ok: shots("ipad") >= 1, blocking: true, hint: "Required because the app runs on iPad.", step: "art" });
  }

  const listingOk = Object.keys(listingProblems(project.listing)).length === 0;
  add({ id: "listing", label: "Store listing is complete", ok: listingOk && done("listing"), blocking: true, hint: listingOk ? "Review the drafted copy and save it." : undefined, step: "listing" });
  if (project.listing.drafted) {
    add({ id: "listing-edited", label: "You've read and edited the drafted copy", ok: false, blocking: false, hint: "Copy in your own voice converts better than a template.", step: "listing" });
  }
  add({ id: "privacy", label: "Privacy policy is published at a public URL", ok: project.hasPrivacyContact && done("privacy"), blocking: true, step: "privacy" });
  add({
    id: "data-safety",
    label: store === "google_play" ? "Data safety answers are ready" : "App privacy answers are ready",
    ok: done("privacy"),
    blocking: true,
    step: "privacy",
  });
  if (input.dataWarnings?.length) {
    add({
      id: "data-match",
      label: "Data answers match what the game sends",
      ok: false,
      blocking: false,
      hint: input.dataWarnings[0],
      step: "privacy",
    });
  }

  // Playtest on a phone-sized touch screen (every store build is a mobile build).
  {
    const fresh = playtest && playtest.gameVersion >= (published?.version ?? input.currentVersion);
    add({
      id: "playtest",
      label: "Mobile playtest passed on a touch screen",
      ok: Boolean(playtest?.ok && fresh),
      blocking: true,
      hint: !playtest ? "Run the playtest from the Build step." : !fresh ? "Run it again on the published version." : "Ask Smith to fix what failed, publish, then run it again.",
      step: "build",
    });
    const check = (id: string) => playtest?.checks.find((c) => c.id === id);
    const errors = check("console-errors");
    add({ id: "console", label: "No errors in the console", ok: Boolean(errors?.ok), blocking: true, hint: errors?.detail, step: "build" });
    const flow = ["start-screen", "pause", "restart"].map(check);
    add({
      id: "game-flow",
      label: "Start screen, pause and restart are there",
      ok: flow.every((c) => c?.ok),
      blocking: false,
      hint: "Reviewers expect a real game loop. Ask Smith to add what's missing.",
      step: "build",
    });
  }

  if (store === "google_play") {
    const report = latestBuild?.status === "succeeded" ? latestBuild.report : null;
    add({
      id: "target-sdk",
      label: `Targets Android API ${PLAY_MIN_TARGET_SDK} or higher`,
      ok: Boolean(report?.targetSdk && report.targetSdk >= PLAY_MIN_TARGET_SDK),
      blocking: true,
      hint: report ? `This build targets API ${report.targetSdk ?? "?"}.` : "Build the app to check.",
      step: "build",
    });
    const size = latestBuild?.aabBytes ?? null;
    add({
      id: "size",
      label: "App bundle is a sensible size",
      ok: size !== null && size < BUNDLE_LIMIT,
      blocking: true,
      hint: size === null ? "Build the app to check." : size > BUNDLE_WARN ? `${Math.round(size / 1048576)} MB is large; players skip big downloads.` : undefined,
      step: "build",
    });
    add({ id: "keystore", label: "You've downloaded the upload key backup", ok: project.keystoreBackedUp, blocking: false, hint: "Without it you can't update the app unless Play App Signing is on.", step: "build" });
  }
  return items;
}

export function blockingProblems(items: ChecklistItem[]): ChecklistItem[] {
  return items.filter((i) => i.blocking && !i.ok);
}

/* --- Store status ------------------------------------------------------- */

export function storeStatus(input: {
  stage: "none" | "in_review" | "live";
  building: boolean;
  hasBuild: boolean;
  uploaded: boolean;
}): StoreStatus {
  if (input.stage === "live") return "live";
  if (input.stage === "in_review") return "in_review";
  if (input.building) return "building";
  if (input.uploaded) return "uploaded";
  if (input.hasBuild) return "ready";
  return "draft";
}
