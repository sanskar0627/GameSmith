import "server-only";

import { and, desc, eq, ne } from "drizzle-orm";

import {
  ASSET_SPECS,
  assetCostMicroUsd,
  assetSlug,
  assetUnits,
  AUDIO_SECONDS,
  UPLOAD_LIMIT,
  WORKSPACE_FILE_LIMIT,
  type AssetKind,
} from "@/lib/assets/catalog";
import { db, type Executor } from "@/lib/db";
import { gameAssets, type GameAsset } from "@/lib/db/schema";
import { requireGameAccessFor } from "@/lib/server/games/access";
import { buildStorage, type BuildStorage } from "@/lib/server/games/storage";
import { InsufficientSparksError } from "@/lib/server/billing/wallet";
import type { SandboxClient } from "@/lib/server/sandbox/client";
import { recordSandbox, runSandbox } from "@/lib/server/sandbox/service";

import { EMPTY_HOLD, holdAssetSparks, recordAssetUsage, resolveAssetPayer, settleAssetSparks, sparksForCost, type AssetHold } from "./billing";
import { blenderConfigured, BlenderJobError, BlenderUnavailableError, DEFAULT_BLENDER_OPTIONS, type BlenderOptions, type ModelInputFormat } from "./blender-client";
import { falDownload, FalError, falRun, type FalDeps } from "./fal";
import { optimizeModel, testBlenderDeps } from "./jobs";
import { acceptsFormat, inspectAudio, MediaError, processImage, sniff, thumbnailOf, type Sniffed } from "./media";
import { cleanStyle, falInput, falOutput, PromptRejectedError, screenPrompt } from "./prompts";

/**
 * The asset pipeline: generate with Fal (or take an upload), process
 * (images to WebP, models through the Blender worker, audio checked), write
 * the playable file into the game's workspace through the sandbox manager,
 * keep the original and a thumbnail in build storage, and bill it.
 *
 * Callers check access first (routes: the owner; agent runs: the run's
 * owner). Everything here re-checks ownership in its queries.
 */

export class AssetError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code?: string,
  ) {
    super(message);
    this.name = "AssetError";
  }
}

/** What can be generated for this user right now, and why not when it can't. */
export type AssetAvailability = {
  mode: "byok" | "credits" | "unavailable";
  blender: boolean;
  kinds: Record<AssetKind, { available: boolean; reason?: string }>;
};

export async function assetAvailability(userId: string, database: Executor = db()): Promise<AssetAvailability> {
  const payer = await resolveAssetPayer(userId, database);
  const blender = blenderConfigured() || !!testBlenderDeps();
  const kinds = {} as AssetAvailability["kinds"];
  for (const kind of Object.keys(ASSET_SPECS) as AssetKind[]) {
    if (payer.mode === "unavailable") kinds[kind] = { available: false, reason: "Add a Fal key in Settings to generate assets." };
    else if (kind === "model" && !blender) kinds[kind] = { available: false, reason: "3D model processing isn't set up on this server." };
    else kinds[kind] = { available: true };
  }
  return { mode: payer.mode, blender, kinds };
}

export type AssetView = {
  id: string;
  kind: AssetKind;
  source: "generated" | "uploaded";
  status: GameAsset["status"];
  name: string;
  prompt: string;
  path: string | null;
  extraPaths: string[];
  bytes: number | null;
  paidWith: "byok" | "credits" | null;
  costMicroUsd: number;
  sparksCharged: number;
  error: string | null;
  hasThumbnail: boolean;
  facts: string[];
  createdAt: string;
};

/** Short facts for the panel: "4,812 triangles (from 30,000)", "1024 x 1024", "2.1 s". */
export function assetFacts(asset: GameAsset): string[] {
  const m = asset.meta as Record<string, unknown>;
  const facts: string[] = [];
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  if (asset.kind === "model") {
    const out = n(m.outputTriangles);
    const input = n(m.inputTriangles);
    if (out !== null) facts.push(`${out.toLocaleString("en-US")} triangles${input && input > out ? ` (from ${input.toLocaleString("en-US")})` : ""}`);
    const lods = Array.isArray(m.lods) ? m.lods.length : 0;
    if (lods) facts.push(`${lods} LOD${lods === 1 ? "" : "s"}`);
    if (m.rigged === true) facts.push(Array.isArray(m.animations) && m.animations.length ? `rigged, ${m.animations.length} animations` : "rigged");
  } else if (asset.kind === "sfx" || asset.kind === "music") {
    const s = n(m.seconds);
    if (s !== null) facts.push(`${s.toFixed(1)} s`);
  } else {
    const w = n(m.width);
    const h = n(m.height);
    if (w && h) facts.push(`${w} x ${h}`);
  }
  if (asset.bytes) facts.push(asset.bytes >= 1024 * 1024 ? `${(asset.bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(asset.bytes / 1024))} KB`);
  return facts;
}

export function toAssetView(asset: GameAsset): AssetView {
  return {
    id: asset.id,
    kind: asset.kind,
    source: asset.source,
    status: asset.status,
    name: asset.name,
    prompt: asset.prompt,
    path: asset.path,
    extraPaths: asset.extraPaths,
    bytes: asset.bytes,
    paidWith: asset.paidWith,
    costMicroUsd: asset.costMicroUsd,
    sparksCharged: asset.sparksCharged,
    error: asset.error,
    hasThumbnail: (asset.meta as { thumbnail?: boolean }).thumbnail === true,
    facts: assetFacts(asset),
    createdAt: asset.createdAt.toISOString(),
  };
}

export async function listAssets(ownerId: string, gameId: string, database: Executor = db()): Promise<GameAsset[]> {
  await requireGameAccessFor(gameId, ownerId, "write", database);
  return database
    .select()
    .from(gameAssets)
    .where(and(eq(gameAssets.gameId, gameId), eq(gameAssets.ownerId, ownerId)))
    .orderBy(desc(gameAssets.createdAt))
    .limit(200);
}

export async function getAsset(ownerId: string, gameId: string, assetId: string, database: Executor = db()): Promise<GameAsset> {
  if (!/^[0-9a-f-]{36}$/i.test(assetId)) throw new AssetError(404, "Not found");
  const [row] = await database
    .select()
    .from(gameAssets)
    .where(and(eq(gameAssets.id, assetId), eq(gameAssets.gameId, gameId), eq(gameAssets.ownerId, ownerId)))
    .limit(1);
  if (!row) throw new AssetError(404, "Not found");
  return row;
}

/** Storage prefix of one asset's original, thumbnail and playable copy. */
export const assetKey = (asset: Pick<GameAsset, "gameId" | "id">, file: string) => `assets/${asset.gameId}/${asset.id}/${file}`;

/* --- Creating ------------------------------------------------------------------- */

function nameFrom(prompt: string): string {
  const words = prompt
    .replace(/[^\p{L}\p{N}\s-]/gu, " ")
    .split(/\s+/)
    .filter((w) => w && !/^(a|an|the|of|with|and|for|in|on|low|poly|stylized|3d)$/i.test(w))
    .slice(0, 4)
    .join(" ");
  return (words || prompt).slice(0, 60).trim() || "Asset";
}

/** A free workspace path for this name and kind (other assets of the game are checked). */
async function allocatePath(gameId: string, kind: AssetKind, name: string, ext: string, database: Executor): Promise<string> {
  const spec = ASSET_SPECS[kind];
  const stem = assetSlug(name);
  const taken = new Set(
    (
      await database
        .select({ path: gameAssets.path })
        .from(gameAssets)
        .where(and(eq(gameAssets.gameId, gameId), ne(gameAssets.status, "failed")))
    ).map((r) => r.path),
  );
  for (let i = 1; i < 100; i++) {
    const candidate = `${spec.folder}/${stem}${i === 1 ? "" : `-${i}`}.${ext}`;
    if (!taken.has(candidate)) return candidate;
  }
  return `${spec.folder}/${stem}-${Date.now().toString(36)}.${ext}`;
}

export type GenerationInput = {
  ownerId: string;
  gameId: string;
  kind: AssetKind;
  prompt: string;
  style?: string;
  name?: string;
  runId?: string | null;
  /** Audio length in seconds. */
  seconds?: number;
  /** Model height in meters and triangle budget (models only). */
  height?: number;
  triangles?: number;
  /** Regenerate this asset: the new file takes its place (same workspace path) once ready. */
  replaceId?: string;
};

/**
 * Checks a generation request and records it (status queued). Throws
 * AssetError with friendly copy when it can't be made. Nothing is charged
 * until runGeneration holds sparks.
 */
export async function createGeneration(input: GenerationInput, database: Executor = db()): Promise<GameAsset> {
  await requireGameAccessFor(input.gameId, input.ownerId, "write", database);
  let prompt: string;
  let style: string;
  try {
    prompt = screenPrompt(input.prompt);
    style = cleanStyle(input.style);
  } catch (error) {
    if (error instanceof PromptRejectedError) throw new AssetError(400, error.message, "prompt");
    throw error;
  }
  const availability = await assetAvailability(input.ownerId, database);
  const kind = availability.kinds[input.kind];
  if (!kind.available) throw new AssetError(503, kind.reason ?? "Asset generation isn't available.", "unavailable");

  const replacing = input.replaceId ? await getAsset(input.ownerId, input.gameId, input.replaceId, database) : null;
  if (replacing && replacing.kind !== input.kind) throw new AssetError(400, "A replacement must be the same kind of asset.");
  const name = (input.name?.trim() || replacing?.name || nameFrom(prompt)).slice(0, 60);
  const spec = ASSET_SPECS[input.kind];
  const path = replacing?.path ?? (await allocatePath(input.gameId, input.kind, name, spec.ext, database));
  const seconds = input.kind === "sfx" || input.kind === "music" ? clampSeconds(input.kind, input.seconds) : undefined;

  const [row] = await database
    .insert(gameAssets)
    .values({
      gameId: input.gameId,
      ownerId: input.ownerId,
      runId: input.runId ?? null,
      kind: input.kind,
      source: "generated",
      status: "queued",
      name,
      prompt,
      style,
      model: spec.endpoint,
      path,
      meta: {
        ...(seconds !== undefined ? { requestedSeconds: seconds } : {}),
        ...(input.kind === "model" ? { targetHeight: clampNumber(input.height, 0.05, 50, 1), triangleBudget: clampNumber(input.triangles, 500, 50_000, 12_000) } : {}),
        ...(replacing ? { replaces: replacing.id } : {}),
      },
    })
    .returning();
  return row!;
}

function clampSeconds(kind: "sfx" | "music", value: number | undefined): number {
  const limits = AUDIO_SECONDS[kind];
  return clampNumber(value, limits.min, limits.max, limits.default);
}

function clampNumber(value: number | undefined, min: number, max: number, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

/** Cost of an asset request before it runs (list price; sparks when paid with sparks). */
export function estimateAsset(kind: AssetKind, seconds?: number) {
  const costMicroUsd = assetCostMicroUsd(kind, { seconds });
  return { costMicroUsd, sparks: sparksForCost(costMicroUsd), units: assetUnits(kind, { seconds }), unit: ASSET_SPECS[kind].unit };
}

/* --- Running ---------------------------------------------------------------------- */

export type PipelineDeps = {
  database?: Executor;
  sandbox?: SandboxClient;
  storage?: BuildStorage;
  fal?: FalDeps;
  /** Fal download host check (tests serve files from a local fake). */
  allowHost?: (url: string) => boolean;
  signal?: AbortSignal;
  /** Called when the asset changes state (the agent tool updates its chat card). */
  onStatus?: (asset: GameAsset) => void;
  /** Called once sparks are held (the agent run lowers its own budget by what came from its hold). */
  onHold?: (hold: AssetHold) => void;
};

async function update(database: Executor, id: string, fields: Partial<typeof gameAssets.$inferInsert>): Promise<GameAsset> {
  const [row] = await database.update(gameAssets).set(fields).where(eq(gameAssets.id, id)).returning();
  return row!;
}

/** Friendly message for anything the pipeline can throw. */
export function describeAssetError(error: unknown): { message: string; code: string } {
  if (error instanceof AssetError) return { message: error.message, code: error.code ?? "asset" };
  if (error instanceof InsufficientSparksError) return { message: "Not enough sparks for this asset. Top up in Billing or add your own Fal key.", code: "no-sparks" };
  if (error instanceof FalError) {
    const extra: Partial<Record<string, string>> = {
      "invalid-key": "Fal rejected the API key. Check it in Settings > API keys.",
      "no-credit": "The Fal account is out of credit. Add credit at fal.ai.",
    };
    return { message: extra[error.code] ?? error.message, code: `fal-${error.code}` };
  }
  if (error instanceof BlenderUnavailableError || error instanceof BlenderJobError) return { message: error.message, code: "blender" };
  if (error instanceof MediaError) return { message: error.message, code: "media" };
  if (error instanceof PromptRejectedError) return { message: error.message, code: "prompt" };
  return { message: "Something went wrong making this asset. Try again.", code: "internal" };
}

async function awakeSandbox(sandbox: SandboxClient, gameId: string, database: Executor) {
  const status = await sandbox.status(gameId);
  if (!status.running) {
    await sandbox.start(gameId);
    await recordSandbox(gameId, "running", database);
  }
}

type Processed = {
  /** Workspace file and its bytes. */
  path: string;
  bytes: Uint8Array;
  contentType: string;
  extras: { path: string; bytes: Uint8Array }[];
  thumbnail: Uint8Array | null;
  meta: Record<string, unknown>;
};

const CONTENT_TYPES: Record<string, string> = {
  glb: "model/gltf-binary",
  webp: "image/webp",
  mp3: "audio/mpeg",
  ogg: "audio/ogg",
  wav: "audio/wav",
};

function withExt(path: string, ext: string): string {
  return path.replace(/\.[a-z0-9]+$/i, `.${ext}`);
}

/** Turns a downloaded or uploaded file into what goes into the game. */
async function processFile(
  asset: GameAsset,
  input: Uint8Array,
  format: Sniffed,
  storage: BuildStorage,
  previewUrl: string | undefined,
  deps: PipelineDeps,
): Promise<Processed> {
  const path = asset.path!;
  if (!acceptsFormat(asset.kind, format)) throw new MediaError(`That file isn't a supported ${ASSET_SPECS[asset.kind].label.toLowerCase()} format.`);

  if (asset.kind === "texture" || asset.kind === "skybox" || asset.kind === "icon") {
    const image = await processImage(asset.kind, input);
    return {
      path: withExt(path, "webp"),
      bytes: image.bytes,
      contentType: "image/webp",
      extras: [],
      thumbnail: image.thumbnail,
      meta: { width: image.width, height: image.height, sourceWidth: image.sourceWidth, sourceHeight: image.sourceHeight },
    };
  }

  if (asset.kind === "sfx" || asset.kind === "music") {
    const audio = inspectAudio(input);
    return {
      path: withExt(path, audio.format),
      bytes: input,
      contentType: CONTENT_TYPES[audio.format]!,
      extras: [],
      thumbnail: null,
      meta: { seconds: audio.seconds, format: audio.format },
    };
  }

  // 3D: always through the Blender worker (clean, scale, decimate, LODs, compress).
  const meta = asset.meta as { targetHeight?: number; triangleBudget?: number };
  const options: BlenderOptions = {
    ...DEFAULT_BLENDER_OPTIONS,
    targetHeight: meta.targetHeight ?? DEFAULT_BLENDER_OPTIONS.targetHeight,
    triangleBudget: meta.triangleBudget ?? DEFAULT_BLENDER_OPTIONS.triangleBudget,
  };
  const key = assetKey(asset, `source.${format}`);
  await storage.put(key, input);
  const result = await optimizeModel({ key, format: format as ModelInputFormat, options });
  const glb = await storage.get(result.glbKey);
  if (!glb) throw new BlenderJobError("The processed model is missing from storage.");
  if (glb.byteLength > WORKSPACE_FILE_LIMIT) {
    throw new MediaError("The model is still larger than 2 MB after optimization. Ask for a simpler model or a lower triangle budget.");
  }
  const extras: Processed["extras"] = [];
  for (const [i, lod] of result.lods.entries()) {
    const bytes = await storage.get(lod.key);
    if (bytes && bytes.byteLength <= WORKSPACE_FILE_LIMIT) extras.push({ path: withExt(path, `lod${i + 1}.glb`), bytes });
  }
  let thumbnail: Uint8Array | null = null;
  if (result.thumbnailKey) {
    const render = await storage.get(result.thumbnailKey);
    if (render) thumbnail = await thumbnailOf(render);
  }
  if (!thumbnail && previewUrl) {
    try {
      const preview = await falDownload(previewUrl, { maxBytes: 8 * 1024 * 1024, signal: deps.signal, deps: { fetch: deps.fal?.fetch, allowHost: deps.allowHost } });
      thumbnail = await thumbnailOf(preview.bytes);
    } catch {
      thumbnail = null;
    }
  }
  const r = result.report;
  return {
    path: withExt(path, "glb"),
    bytes: glb,
    contentType: CONTENT_TYPES.glb!,
    extras,
    thumbnail,
    meta: {
      inputTriangles: r.inputTriangles,
      outputTriangles: r.outputTriangles,
      inputBytes: r.inputBytes,
      dimensions: r.dimensions,
      textures: r.textures,
      rigged: r.rigged,
      rigNote: r.rigNote,
      animations: r.animations,
      compression: r.compression,
      warnings: r.warnings,
      lods: result.lods.map((l, i) => ({ path: withExt(path, `lod${i + 1}.glb`), ratio: l.ratio, triangles: l.triangles })),
      processSeconds: r.seconds,
    },
  };
}

/** Writes the processed asset into the workspace and storage and marks it ready. */
async function land(asset: GameAsset, processed: Processed, deps: PipelineDeps, database: Executor, storage: BuildStorage) {
  const sandbox = deps.sandbox ?? runSandbox();
  await awakeSandbox(sandbox, asset.gameId, database);
  await sandbox.writeFile(asset.gameId, processed.path, processed.bytes);
  for (const extra of processed.extras) await sandbox.writeFile(asset.gameId, extra.path, extra.bytes);
  const ext = processed.path.split(".").pop()!;
  await storage.put(assetKey(asset, `file.${ext}`), processed.bytes);
  if (processed.thumbnail) await storage.put(assetKey(asset, "thumb.webp"), processed.thumbnail);
}

/** The replaced asset goes away once its replacement is in place (its usage stays in run_usage). */
async function retire(asset: GameAsset, database: Executor, storage: BuildStorage, deps: PipelineDeps, newPaths: string[]) {
  const replaces = (asset.meta as { replaces?: string }).replaces;
  if (!replaces) return;
  const [old] = await database
    .delete(gameAssets)
    .where(and(eq(gameAssets.id, replaces), eq(gameAssets.ownerId, asset.ownerId), eq(gameAssets.gameId, asset.gameId)))
    .returning();
  if (!old) return;
  await storage.deletePrefix(`assets/${old.gameId}/${old.id}`).catch(() => {});
  // Old files the new asset didn't overwrite (a different extension, LODs it no longer has).
  const sandbox = deps.sandbox ?? runSandbox();
  for (const file of [old.path, ...old.extraPaths]) {
    if (file && !newPaths.includes(file)) await sandbox.deleteFile(old.gameId, file).catch(() => {});
  }
}

/**
 * Generates a queued asset end to end. Never throws for asset problems: the
 * row ends `ready` or `failed` (with a friendly error) and is returned.
 * Sparks: held before Fal is called; charged in full once Fal has made the
 * asset (Fal bills it even if processing fails later); released otherwise.
 */
export async function runGeneration(assetId: string, deps: PipelineDeps = {}): Promise<GameAsset> {
  const database = deps.database ?? db();
  const storage = deps.storage ?? buildStorage();
  const [claimed] = await database
    .update(gameAssets)
    .set({ status: "generating", error: null })
    .where(and(eq(gameAssets.id, assetId), eq(gameAssets.status, "queued"), eq(gameAssets.source, "generated")))
    .returning();
  if (!claimed) {
    const [row] = await database.select().from(gameAssets).where(eq(gameAssets.id, assetId)).limit(1);
    if (!row) throw new AssetError(404, "Not found");
    return row;
  }
  let asset = claimed;
  deps.onStatus?.(asset);

  const seconds = (asset.meta as { requestedSeconds?: number }).requestedSeconds;
  const units = assetUnits(asset.kind, { seconds });
  const cost = assetCostMicroUsd(asset.kind, { seconds });
  let hold: AssetHold = EMPTY_HOLD;
  let paidWith: "byok" | "credits" | null = null;
  let falDone = false;

  try {
    const payer = await resolveAssetPayer(asset.ownerId, database);
    if (payer.mode === "unavailable") throw new AssetError(503, "Add a Fal key in Settings to generate assets.", "unavailable");
    paidWith = payer.mode;
    const sparks = payer.mode === "credits" ? sparksForCost(cost) : 0;
    if (sparks > 0) {
      hold = await holdAssetSparks({ userId: asset.ownerId, assetId: asset.id, sparks, runId: asset.runId }, database);
      deps.onHold?.(hold);
      asset = await update(database, asset.id, { meta: { ...asset.meta, hold } });
    }

    const spec = ASSET_SPECS[asset.kind];
    const { output, requestId } = await falRun(spec.endpoint, falInput(asset.kind, asset.prompt, asset.style, { seconds }), {
      key: payer.key,
      signal: deps.signal,
      timeoutMs: asset.kind === "model" || asset.kind === "music" ? 6 * 60_000 : 2 * 60_000,
      deps: deps.fal,
    });
    falDone = true;
    const files = falOutput(asset.kind, output);
    const download = await falDownload(files.url, {
      maxBytes: asset.kind === "model" ? 80 * 1024 * 1024 : 30 * 1024 * 1024,
      signal: deps.signal,
      deps: { fetch: deps.fal?.fetch, allowHost: deps.allowHost },
    });
    await storage.put(assetKey(asset, `original.${extFromUrl(files.url, asset.kind)}`), download.bytes);

    asset = await update(database, asset.id, { status: "processing", meta: { ...asset.meta, falRequestId: requestId } });
    deps.onStatus?.(asset);
    const format = sniff(download.bytes, files.url);
    const processed = await processFile(asset, download.bytes, format, storage, files.previewUrl, deps);
    await land(asset, processed, deps, database, storage);

    const charged = await settleAssetSparks({ userId: asset.ownerId, assetId: asset.id, hold, chargeSparks: hold.sparks }, database);
    await recordAssetUsage(
      { userId: asset.ownerId, gameId: asset.gameId, runId: asset.runId, kind: asset.kind, paidWith, outcome: "settled", units, costMicroUsd: cost, sparksCharged: charged },
      database,
    );
    asset = await update(database, asset.id, {
      status: "ready",
      path: processed.path,
      extraPaths: processed.extras.map((e) => e.path),
      contentType: processed.contentType,
      bytes: processed.bytes.byteLength,
      paidWith,
      costMicroUsd: cost,
      sparksCharged: charged,
      meta: { ...asset.meta, ...processed.meta, thumbnail: !!processed.thumbnail, hold: undefined },
    });
    await retire(asset, database, storage, deps, [processed.path, ...processed.extras.map((e) => e.path)]);
    deps.onStatus?.(asset);
    return asset;
  } catch (error) {
    const { message, code } = describeAssetError(error);
    if (code === "internal") console.error("[assets] generation failed", asset.id, error);
    let charged = 0;
    try {
      charged = await settleAssetSparks({ userId: asset.ownerId, assetId: asset.id, hold, chargeSparks: falDone ? hold.sparks : 0 }, database);
      if (falDone && paidWith) {
        await recordAssetUsage(
          { userId: asset.ownerId, gameId: asset.gameId, runId: asset.runId, kind: asset.kind, paidWith, outcome: "failed", units, costMicroUsd: cost, sparksCharged: charged },
          database,
        );
      }
    } catch (settleError) {
      console.error("[assets] settling a failed asset failed", asset.id, settleError);
    }
    asset = await update(database, asset.id, {
      status: "failed",
      error: message,
      paidWith,
      costMicroUsd: falDone ? cost : 0,
      sparksCharged: charged,
      meta: { ...asset.meta, errorCode: code, hold: undefined },
    });
    deps.onStatus?.(asset);
    return asset;
  }
}

function extFromUrl(url: string, kind: AssetKind): string {
  const ext = /\.([a-z0-9]{2,5})(?:\?|#|$)/i.exec(new URL(url, "https://x").pathname)?.[1]?.toLowerCase();
  if (ext && /^(glb|gltf|fbx|obj|png|jpg|jpeg|webp|mp3|ogg|wav)$/.test(ext)) return ext;
  return kind === "model" ? "glb" : kind === "sfx" || kind === "music" ? "mp3" : "png";
}

/* --- Uploads ---------------------------------------------------------------------- */

export type UploadInput = {
  ownerId: string;
  gameId: string;
  kind: AssetKind;
  filename: string;
  bytes: Uint8Array;
  name?: string;
  replaceId?: string;
  height?: number;
};

/**
 * "Use your own": records the upload and keeps the original in storage. The
 * file is processed by runAssetJob (models need the Blender worker; a GLB
 * under 2 MB goes in as-is when the worker isn't set up).
 */
export async function createUpload(input: UploadInput, database: Executor = db(), storage: BuildStorage = buildStorage()): Promise<GameAsset> {
  await requireGameAccessFor(input.gameId, input.ownerId, "write", database);
  if (input.bytes.byteLength === 0) throw new AssetError(400, "That file is empty.");
  if (input.bytes.byteLength > UPLOAD_LIMIT) throw new AssetError(413, "Files can be up to 25 MB.");
  const format = sniff(input.bytes, input.filename);
  if (!acceptsFormat(input.kind, format)) {
    throw new AssetError(415, `Use ${ASSET_SPECS[input.kind].uploads.map((e) => e.toUpperCase()).join(", ")} for a ${ASSET_SPECS[input.kind].label.toLowerCase()}.`);
  }
  if (input.kind === "model" && format !== "glb" && !(blenderConfigured() || testBlenderDeps())) {
    throw new AssetError(503, "Only GLB models can be uploaded on this server (3D processing isn't set up).");
  }
  const replacing = input.replaceId ? await getAsset(input.ownerId, input.gameId, input.replaceId, database) : null;
  if (replacing && replacing.kind !== input.kind) throw new AssetError(400, "A replacement must be the same kind of asset.");
  const fromFile = input.filename.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim();
  const name = (input.name?.trim() || replacing?.name || fromFile || "Upload").slice(0, 60);
  const ext = input.kind === "model" ? "glb" : input.kind === "sfx" || input.kind === "music" ? (format as string) : "webp";
  const path = replacing ? withExt(replacing.path!, ext) : await allocatePath(input.gameId, input.kind, name, ext, database);
  const [row] = await database
    .insert(gameAssets)
    .values({
      gameId: input.gameId,
      ownerId: input.ownerId,
      kind: input.kind,
      source: "uploaded",
      status: "queued",
      name,
      path,
      meta: {
        uploadFormat: format,
        ...(input.kind === "model" ? { targetHeight: clampNumber(input.height, 0.05, 50, 1), triangleBudget: 20_000 } : {}),
        ...(replacing ? { replaces: replacing.id } : {}),
      },
    })
    .returning();
  await storage.put(assetKey(row!, `original.${format}`), input.bytes);
  return row!;
}

export async function runUpload(assetId: string, deps: PipelineDeps = {}): Promise<GameAsset> {
  const database = deps.database ?? db();
  const storage = deps.storage ?? buildStorage();
  const [claimed] = await database
    .update(gameAssets)
    .set({ status: "processing", error: null })
    .where(and(eq(gameAssets.id, assetId), eq(gameAssets.status, "queued"), eq(gameAssets.source, "uploaded")))
    .returning();
  if (!claimed) {
    const [row] = await database.select().from(gameAssets).where(eq(gameAssets.id, assetId)).limit(1);
    if (!row) throw new AssetError(404, "Not found");
    return row;
  }
  let asset = claimed;
  try {
    const format = (asset.meta as { uploadFormat?: Sniffed }).uploadFormat ?? null;
    const original = await storage.get(assetKey(asset, `original.${format}`));
    if (!original) throw new AssetError(410, "The uploaded file is missing. Upload it again.");
    let processed: Processed;
    if (asset.kind === "model" && !(blenderConfigured() || testBlenderDeps())) {
      if (format !== "glb" || original.byteLength > WORKSPACE_FILE_LIMIT) throw new AssetError(413, "Without 3D processing, models must be GLB files under 2 MB.");
      processed = { path: asset.path!, bytes: original, contentType: CONTENT_TYPES.glb!, extras: [], thumbnail: null, meta: { optimized: false } };
    } else {
      processed = await processFile(asset, original, format, storage, undefined, deps);
    }
    await land(asset, processed, deps, database, storage);
    asset = await update(database, asset.id, {
      status: "ready",
      path: processed.path,
      extraPaths: processed.extras.map((e) => e.path),
      contentType: processed.contentType,
      bytes: processed.bytes.byteLength,
      meta: { ...asset.meta, ...processed.meta, thumbnail: !!processed.thumbnail },
    });
    await retire(asset, database, storage, deps, [processed.path, ...processed.extras.map((e) => e.path)]);
    return asset;
  } catch (error) {
    const { message, code } = describeAssetError(error);
    if (code === "internal") console.error("[assets] upload failed", asset.id, error);
    return update(database, asset.id, { status: "failed", error: message, meta: { ...asset.meta, errorCode: code } });
  }
}

/** The background job: a generation or an upload, whichever the row is. */
export async function runAssetJob(assetId: string, deps: PipelineDeps = {}): Promise<GameAsset> {
  const database = deps.database ?? db();
  const [row] = await database.select({ source: gameAssets.source }).from(gameAssets).where(eq(gameAssets.id, assetId)).limit(1);
  if (!row) throw new AssetError(404, "Not found");
  return row.source === "uploaded" ? runUpload(assetId, deps) : runGeneration(assetId, deps);
}

/** Assets stuck mid-pipeline (a worker died) fail after this long, releasing their holds. */
export const ASSET_STALE_MS = 20 * 60_000;

export async function sweepStaleAssets(database: Executor = db(), now = new Date()): Promise<number> {
  const stale = await database
    .select()
    .from(gameAssets)
    .where(and(ne(gameAssets.status, "ready"), ne(gameAssets.status, "failed")))
    .limit(100);
  let failed = 0;
  for (const asset of stale) {
    if (now.getTime() - asset.updatedAt.getTime() < ASSET_STALE_MS) continue;
    const hold = (asset.meta as { hold?: AssetHold }).hold;
    if (hold) await settleAssetSparks({ userId: asset.ownerId, assetId: asset.id, hold, chargeSparks: 0 }, database).catch(() => 0);
    await update(database, asset.id, { status: "failed", error: "This asset stopped responding. Try again.", meta: { ...asset.meta, hold: undefined } });
    failed++;
  }
  return failed;
}

/* --- Deleting ---------------------------------------------------------------------- */

/** Removes an asset: its workspace files (best effort), stored files and row. */
export async function deleteAsset(ownerId: string, gameId: string, assetId: string, deps: PipelineDeps = {}): Promise<void> {
  const database = deps.database ?? db();
  const storage = deps.storage ?? buildStorage();
  await requireGameAccessFor(gameId, ownerId, "write", database);
  const asset = await getAsset(ownerId, gameId, assetId, database);
  if (asset.status === "queued" || asset.status === "generating" || asset.status === "processing") {
    throw new AssetError(409, "Wait for this asset to finish first.");
  }
  if (asset.status === "ready") {
    try {
      const sandbox = deps.sandbox ?? runSandbox();
      await awakeSandbox(sandbox, gameId, database);
      for (const file of [asset.path, ...asset.extraPaths]) if (file) await sandbox.deleteFile(gameId, file).catch(() => {});
    } catch (error) {
      console.error("[assets] could not remove workspace files", asset.id, (error as Error).message);
    }
  }
  await storage.deletePrefix(`assets/${gameId}/${asset.id}`).catch(() => {});
  await database.delete(gameAssets).where(and(eq(gameAssets.id, asset.id), eq(gameAssets.ownerId, ownerId)));
}

/** Bytes of a stored file of a ready asset (thumbnail or playable copy), or null. */
export async function readAssetFile(asset: GameAsset, which: "thumb" | "file", storage: BuildStorage = buildStorage()): Promise<{ bytes: Uint8Array; type: string } | null> {
  if (which === "thumb") {
    const bytes = await storage.get(assetKey(asset, "thumb.webp"));
    return bytes ? { bytes, type: "image/webp" } : null;
  }
  if (asset.status !== "ready" || !asset.path) return null;
  const ext = asset.path.split(".").pop()!;
  const bytes = await storage.get(assetKey(asset, `file.${ext}`));
  return bytes ? { bytes, type: CONTENT_TYPES[ext] ?? "application/octet-stream" } : null;
}

/** Totals for the panel header: list price and sparks spent on this game's assets. */
export function assetTotals(assets: GameAsset[]) {
  return assets.reduce(
    (acc, a) => ({ costMicroUsd: acc.costMicroUsd + a.costMicroUsd, sparks: acc.sparks + a.sparksCharged }),
    { costMicroUsd: 0, sparks: 0 },
  );
}
