/**
 * Generated game assets: what can be made, with which Fal endpoint, and what
 * it costs. Safe to import from client components (no secrets).
 *
 * Prices are Fal list prices in integer micro-USD, checked on each model's
 * fal.ai page on 2026-12-24 (see the source link on each entry). Fal bills
 * images per megapixel; we round megapixels up so an estimate is never
 * lower than the bill. Review these in every PR that edits this file.
 */

export const ASSET_KINDS = ["model", "texture", "skybox", "icon", "sfx", "music"] as const;
export type AssetKind = (typeof ASSET_KINDS)[number];

export function isAssetKind(value: unknown): value is AssetKind {
  return typeof value === "string" && (ASSET_KINDS as readonly string[]).includes(value);
}

export type AssetStatus = "queued" | "generating" | "processing" | "ready" | "failed";

/** How a kind's price scales: per request, per image megapixel, per audio second or minute. */
export type AssetUnit = "model" | "megapixel" | "second" | "minute";

export type AssetSpec = {
  kind: AssetKind;
  label: string;
  /** Plain description for the panel and the tool docs. */
  blurb: string;
  /** Fal endpoint id (queue.fal.run/<endpoint>). */
  endpoint: string;
  unit: AssetUnit;
  /** micro-USD per unit. */
  unitPrice: number;
  /** Where the price comes from. */
  source: string;
  /** Workspace folder the playable file goes to (served by Vite from public/). */
  folder: string;
  /** File extension of the playable file. */
  ext: string;
  /** Upload formats accepted for "use your own" (lower-case extensions). */
  uploads: readonly string[];
};

const usd = (dollars: number) => Math.round(dollars * 1_000_000);

export const ASSET_SPECS: Record<AssetKind, AssetSpec> = {
  model: {
    kind: "model",
    label: "3D model",
    blurb: "A textured 3D object or character, cleaned up and compressed for the web.",
    endpoint: "tripo3d/h3.1/text-to-3d",
    unit: "model",
    // Standard textures with PBR: $0.20 per model.
    unitPrice: usd(0.2),
    source: "fal.ai/models/tripo3d/h3.1/text-to-3d",
    folder: "public/assets/gen/models",
    ext: "glb",
    uploads: ["glb", "gltf", "obj", "fbx"],
  },
  texture: {
    kind: "texture",
    label: "Texture",
    blurb: "A seamless, tileable surface texture (ground, walls, materials).",
    endpoint: "fal-ai/flux-2/turbo",
    unit: "megapixel",
    unitPrice: usd(0.008),
    source: "fal.ai/models/fal-ai/flux-2/turbo",
    folder: "public/assets/gen/textures",
    ext: "webp",
    uploads: ["png", "jpg", "jpeg", "webp"],
  },
  skybox: {
    kind: "skybox",
    label: "Skybox",
    blurb: "A 360 degree panorama for the sky and horizon (equirectangular).",
    endpoint: "fal-ai/flux-2",
    unit: "megapixel",
    unitPrice: usd(0.012),
    source: "fal.ai/models/fal-ai/flux-2",
    folder: "public/assets/gen/skyboxes",
    ext: "webp",
    uploads: ["png", "jpg", "jpeg", "webp"],
  },
  icon: {
    kind: "icon",
    label: "Icon",
    blurb: "A square icon for menus, power-ups or the app store.",
    endpoint: "fal-ai/flux-2",
    unit: "megapixel",
    unitPrice: usd(0.012),
    source: "fal.ai/models/fal-ai/flux-2",
    folder: "public/assets/gen/icons",
    ext: "webp",
    uploads: ["png", "jpg", "jpeg", "webp"],
  },
  sfx: {
    kind: "sfx",
    label: "Sound effect",
    blurb: "A short sound: jumps, coins, hits, explosions, UI clicks.",
    endpoint: "elevenlabs/sound-effects/v3",
    unit: "second",
    unitPrice: usd(0.002),
    source: "fal.ai/models/elevenlabs/sound-effects/v3",
    folder: "public/assets/gen/audio",
    ext: "mp3",
    uploads: ["mp3", "ogg", "wav"],
  },
  music: {
    kind: "music",
    label: "Music loop",
    blurb: "An instrumental background track that loops.",
    endpoint: "elevenlabs/music/v2",
    unit: "minute",
    // $0.60 per output minute, rounded up to the next minute.
    unitPrice: usd(0.6),
    source: "fal.ai/models/elevenlabs/music/v2",
    folder: "public/assets/gen/audio",
    ext: "mp3",
    uploads: ["mp3", "ogg", "wav"],
  },
};

/** Generation sizes (pixels) per image kind. Flux 2 accepts 512 to 2048 per side. */
export const IMAGE_SIZES: Record<"texture" | "skybox" | "icon", { width: number; height: number }> = {
  texture: { width: 1024, height: 1024 },
  skybox: { width: 2048, height: 1024 },
  icon: { width: 1024, height: 1024 },
};

/** Audio lengths in seconds: default and hard cap per kind. */
export const AUDIO_SECONDS = {
  sfx: { default: 2, min: 0.5, max: 10 },
  music: { default: 45, min: 10, max: 60 },
} as const;

/** Billed units for one asset of this kind (rounded up, never zero). */
export function assetUnits(kind: AssetKind, options: { seconds?: number } = {}): number {
  const spec = ASSET_SPECS[kind];
  switch (spec.unit) {
    case "model":
      return 1;
    case "megapixel": {
      const size = IMAGE_SIZES[kind as keyof typeof IMAGE_SIZES];
      return Math.max(1, Math.ceil((size.width * size.height) / 1_000_000));
    }
    case "second": {
      const limits = AUDIO_SECONDS.sfx;
      const seconds = clampSeconds(options.seconds ?? limits.default, limits.min, limits.max);
      return Math.max(1, Math.ceil(seconds));
    }
    case "minute": {
      const limits = AUDIO_SECONDS.music;
      const seconds = clampSeconds(options.seconds ?? limits.default, limits.min, limits.max);
      return Math.max(1, Math.ceil(seconds / 60));
    }
  }
}

function clampSeconds(value: number, min: number, max: number): number {
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min;
}

/** List price of one asset in micro-USD. */
export function assetCostMicroUsd(kind: AssetKind, options: { seconds?: number } = {}): number {
  return assetUnits(kind, options) * ASSET_SPECS[kind].unitPrice;
}

/** Limits for one agent run (the panel has its own rate limit). */
export const ASSET_RUN_LIMITS = {
  /** Assets one agent run may generate. */
  maxAssets: 8,
  /** 3D models one agent run may generate (the most expensive kind). */
  maxModels: 4,
  /** List-price spend one agent run may put into assets. */
  maxCostMicroUsd: usd(2),
} as const;

/** Biggest file that fits in a game workspace (sandbox manager limit). */
export const WORKSPACE_FILE_LIMIT = 2 * 1024 * 1024;

/** Biggest upload accepted for "use your own". */
export const UPLOAD_LIMIT = 25 * 1024 * 1024;

/** A safe file stem from a name: "Red Fox!" -> "red-fox". */
export function assetSlug(name: string): string {
  const slug = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return slug || "asset";
}
