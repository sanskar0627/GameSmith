import type { ServicesUsage } from "@/lib/services/usage";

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
  title: string;
  shortDescription: string;
  fullDescription: string;
  keywords: string;
  category: GameCategory;
  contactEmail: string;
  website: string;
  drafted: boolean;
};

export type ContentRating = {
  violence: "none" | "cartoon" | "fantasy" | "realistic";
  blood: boolean;
  fear: "none" | "mild" | "strong";
  language: boolean;
  gambling: boolean;
  userInteraction: boolean;
  purchases: boolean;
  ads: boolean;
  targetsChildren: boolean;
};

export type PrivacyPolicy = {
  publisher: string;
  contactEmail: string;
  extra: string;
  updatedAt: string | null;
};

export type DataSafety = {
  collectsData: boolean;
  sharesData: boolean;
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
  blocking: boolean;
  hint?: string;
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
