import type { OriginPreset } from "@/lib/services/origins";

export const PORTALS = ["itch", "poki", "crazygames", "discord", "telegram", "youtube"] as const;
export type PortalId = (typeof PORTALS)[number];

export const PORTAL_CONNECTIONS = ["itch"] as const;
export type PortalConnectionKind = (typeof PORTAL_CONNECTIONS)[number];

export type PortalCheckStatus = "pass" | "fail" | "warn" | "manual";

export type PortalCheck = {
  id: string;
  label: string;
  status: PortalCheckStatus;
  detail?: string;
};

export type PortalSettings = {
  itchTarget?: string;
  itchChannel?: string;
  discordClientId?: string;
  telegramBot?: string;
};

export type PortalMeta = {
  id: PortalId;
  name: string;
  tagline: string;
  sdkScript: string | null;
  docsUrl: string;
  submitUrl: string;
  ads: boolean;
  upload: "api" | "manual";
};

export const PORTAL_META: Record<PortalId, PortalMeta> = {
  itch: {
    id: "itch",
    name: "itch.io",
    tagline: "Indie storefront. Plays in the browser on your game page.",
    sdkScript: null,
    docsUrl: "https://itch.io/docs/creators/html5",
    submitUrl: "https://itch.io/game/new",
    ads: false,
    upload: "api",
  },
  poki: {
    id: "poki",
    name: "Poki",
    tagline: "Huge web game site. Revenue share from ads, reviewed by Poki.",
    sdkScript: "https://game-cdn.poki.com/scripts/v2/poki-sdk.js",
    docsUrl: "https://sdk.poki.com/html5",
    submitUrl: "https://developers.poki.com",
    ads: true,
    upload: "manual",
  },
  crazygames: {
    id: "crazygames",
    name: "CrazyGames",
    tagline: "Web game site with ads and a mobile app. Open submissions.",
    sdkScript: "https://sdk.crazygames.com/crazygames-sdk-v3.js",
    docsUrl: "https://docs.crazygames.com/sdk/html5-v3/intro",
    submitUrl: "https://developer.crazygames.com",
    ads: true,
    upload: "manual",
  },
  discord: {
    id: "discord",
    name: "Discord Activities",
    tagline: "Play together inside a Discord call or chat.",
    sdkScript: null,
    docsUrl: "https://docs.discord.com/developers/activities/building-an-activity",
    submitUrl: "https://discord.com/developers/applications",
    ads: false,
    upload: "manual",
  },
  telegram: {
    id: "telegram",
    name: "Telegram Mini App",
    tagline: "Opens from a Telegram bot, full screen on phones.",
    sdkScript: "https://telegram.org/js/telegram-web-app.js",
    docsUrl: "https://core.telegram.org/bots/webapps",
    submitUrl: "https://t.me/BotFather",
    ads: false,
    upload: "manual",
  },
  youtube: {
    id: "youtube",
    name: "YouTube Playables",
    tagline: "Instant games inside the YouTube app and site.",
    sdkScript: "https://www.youtube.com/game_api/v1",
    docsUrl: "https://developers.google.com/youtube/gaming/playables/reference/getting_started",
    submitUrl: "https://developers.google.com/youtube/gaming/playables",
    ads: false,
    upload: "manual",
  },
};

export type PortalReleaseInfo = {
  id: string;
  portal: PortalId;
  status: "uploading" | "uploaded" | "failed";
  target: string;
  version: number;
  bytes: number;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
};

export type PortalConnectionInfo = {
  kind: PortalConnectionKind;
  label: string;
  status: "valid" | "invalid" | "unverified";
  verifiedAt: string | null;
};

export type PortalCard = {
  id: PortalId;
  checks: PortalCheck[];
  blocking: number;
  status: "blocked" | "ready" | "uploading" | "uploaded";
  packageBytes: number | null;
  downloadUrl: string;
  setupSteps: string[];
};

export type PortalsState = {
  gameId: string;
  gameTitle: string;
  published: { version: number; bytes: number; files: number } | null;
  settings: PortalSettings;
  cards: PortalCard[];
  connections: PortalConnectionInfo[];
  releases: PortalReleaseInfo[];
  capabilities: { itchUpload: boolean };
  online: { origins: string[]; presets: OriginPreset[]; apiHost: string; servicesPortals: PortalId[] };
};
