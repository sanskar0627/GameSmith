import type { ServicesUsage } from "@/lib/services/usage";

/**
 * Shapes for shipping a game to the app stores. Client safe: the wizard,
 * the server and the database schema share them.
 */

export const PLAY_CATEGORIES = [
  "Action",
  "Adventure",
  "Arcade",
  "Board",
  "Card",
  "Casual",
  "Educational",
  "Music",
  "Puzzle",
  "Racing",
  "Role Playing",
  "Simulation",
  "Sports",
  "Strategy",
  "Trivia",
  "Word",
] as const;
export type GameCategory = (typeof PLAY_CATEGORIES)[number];

export type AppListing = {
  /** Store title (Google Play max 30, App Store name max 30). */
  title: string;
  /** Google Play short description (max 80) and App Store subtitle source (max 30). */
  shortDescription: string;
  /** Full description (max 4000). */
  fullDescription: string;
  /** App Store keywords, comma separated (max 100 characters). */
  keywords: string;
  category: GameCategory;
  /** Shown on the listing and the privacy policy. Required by both stores. */
  contactEmail: string;
  website: string;
  /** Copy was drafted by GameSmith and not edited yet. */
  drafted: boolean;
};

/** Content rating questionnaire answers (a subset that matters for small games; IARC asks the rest in the console). */
export type ContentRating = {
  violence: "none" | "cartoon" | "fantasy" | "realistic";
  blood: boolean;
  fear: "none" | "mild" | "strong";
  language: boolean;
  gambling: boolean;
  userInteraction: boolean;
  purchases: boolean;
  ads: boolean;
  /** Made for children under 13 (Play Families policy, App Store Kids category). */
  targetsChildren: boolean;
};

export type PrivacyPolicy = {
  /** Who publishes the app (person or studio name). */
  publisher: string;
  contactEmail: string;
  /** Owner's own text, appended under the generated policy. */
  extra: string;
  /** Last time the owner saved it (shown as the effective date). */
  updatedAt: string | null;
};

/** Google Play data safety + App Store app privacy answers. GameSmith games collect nothing by default. */
export type DataSafety = {
  collectsData: boolean;
  sharesData: boolean;
  /** Games keep scores and settings in local storage on the device only. */
  localStorageOnly: boolean;
  usesAds: boolean;
  usesAnalytics: boolean;
  services?: ServicesUsage | null;
};

export type ScreenshotDevice = "phone" | "tablet" | "iphone" | "ipad";

export type ScreenshotAsset = {
  device: ScreenshotDevice;
  key: string;
  width: number;
  height: number;
  source: "captured" | "uploaded";
};

export type MobilePlaytestCheck = {
  id: string;
  label: string;
  ok: boolean;
  /** Blocking checks fail the playtest; the rest are advice. */
  blocking: boolean;
  detail?: string;
};

export type MobilePlaytestResult = {
  ok: boolean;
  at: string;
  gameVersion: number;
  viewport: { width: number; height: number };
  checks: MobilePlaytestCheck[];
};

export const WIZARD_STEPS = ["platforms", "identity", "art", "listing", "privacy", "build", "release", "portals"] as const;
export type WizardStep = (typeof WIZARD_STEPS)[number];

export type ChecklistItem = {
  id: string;
  label: string;
  ok: boolean;
  /** Blocking items must pass before building or uploading; others are warnings. */
  blocking: boolean;
  hint?: string;
  /** Wizard step that fixes it. */
  step?: WizardStep;
};

export type StoreKind = "google_play" | "app_store";

export type StoreStatus =
  | "draft"
  | "building"
  | "ready"
  | "uploaded"
  | "in_review"
  | "live";

export const STORE_STATUS_LABELS: Record<StoreStatus, string> = {
  draft: "Draft",
  building: "Building",
  ready: "Ready to upload",
  uploaded: "Uploaded to internal testing",
  in_review: "In review",
  live: "Live",
};

/** What the ship page needs about a native build (no storage keys). */
export type NativeBuildInfo = {
  id: string;
  status: "queued" | "building" | "succeeded" | "failed";
  phase: string | null;
  versionName: string;
  versionCode: number;
  gameVersion: number;
  error: string | null;
  aabBytes: number | null;
  apkBytes: number | null;
  createdAt: string;
  finishedAt: string | null;
  /** Public install link for the test APK (QR code), when succeeded. */
  installUrl: string | null;
  report: {
    targetSdk?: number;
    minSdk?: number;
    permissions?: string[];
    hasIndexHtml?: boolean;
    signer?: string;
  } | null;
};

export type StoreConnectionInfo = {
  store: StoreKind;
  label: string;
  status: "valid" | "invalid" | "unverified";
  verifiedAt: string | null;
};

export type StoreReleaseInfo = {
  id: string;
  store: StoreKind;
  track: string;
  versionCode: number;
  status: "uploading" | "uploaded" | "failed";
  releaseStatus: string | null;
  error: string | null;
  createdAt: string;
};

export type ShipActivity = {
  kind: "playtest" | "screenshots";
  status: "running" | "done" | "failed";
  at: string;
  error?: string;
};
