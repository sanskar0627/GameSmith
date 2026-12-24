import "server-only";

import { auth } from "@clerk/nextjs/server";

import { ASSET_KINDS, ASSET_SPECS, type AssetKind } from "@/lib/assets/catalog";
import { db, type Executor } from "@/lib/db";
import { GameNotFoundError, requireGameAccessFor } from "@/lib/server/games/access";
import { RateLimiter, tooManyRequests } from "@/lib/server/rate-limit";
import { SandboxNotConfiguredError } from "@/lib/server/sandbox/service";

import { AssetError, assetAvailability, assetTotals, estimateAsset, listAssets, toAssetView, type AssetAvailability, type AssetView } from "./service";

/**
 * Asset routes answer 404 to anyone who isn't the owner, signed out
 * included, so neither the game nor its assets can be probed.
 */
export class NotFound extends Error {}

export async function ownerId(): Promise<string> {
  const { userId } = await auth();
  if (!userId) throw new NotFound();
  return userId;
}

export const privateHeaders = {
  "cache-control": "private, no-store",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};

export function notFound() {
  return Response.json({ error: "Not found" }, { status: 404, headers: privateHeaders });
}

export function assetErrorResponse(error: unknown): Response {
  if (error instanceof NotFound || error instanceof GameNotFoundError) return notFound();
  if (error instanceof AssetError) {
    if (error.status === 404) return notFound();
    return Response.json({ error: error.message, code: error.code }, { status: error.status, headers: privateHeaders });
  }
  if (error instanceof SandboxNotConfiguredError) return Response.json({ error: error.message }, { status: 503, headers: privateHeaders });
  console.error("[assets] unexpected error", error);
  return Response.json({ error: "Something went wrong." }, { status: 500, headers: privateHeaders });
}

/** Generations and uploads from the panel, per user. Agent runs have their own per-turn caps. */
export const panelLimiter = new RateLimiter({ name: "asset-panel", limit: 20, windowMs: 10 * 60_000 });

export async function limited(userId: string): Promise<Response | null> {
  const result = await panelLimiter.check(userId);
  return result.ok ? null : tooManyRequests(result, "That's a lot of assets at once. Give it a few minutes.");
}

/** What the Assets panel shows. Client-safe. */
export type AssetPanelState = {
  assets: AssetView[];
  availability: AssetAvailability;
  totals: { costMicroUsd: number; sparks: number };
  /** Price of one asset of each kind (default length for audio). */
  estimates: Record<AssetKind, { costMicroUsd: number; sparks: number; label: string }>;
};

export async function panelState(userId: string, gameId: string, database: Executor = db()): Promise<AssetPanelState> {
  await requireGameAccessFor(gameId, userId, "write", database);
  const [rows, availability] = await Promise.all([listAssets(userId, gameId, database), assetAvailability(userId, database)]);
  const estimates = {} as AssetPanelState["estimates"];
  for (const kind of ASSET_KINDS) {
    const e = estimateAsset(kind);
    estimates[kind] = { costMicroUsd: e.costMicroUsd, sparks: availability.mode === "byok" ? 0 : e.sparks, label: ASSET_SPECS[kind].label };
  }
  return { assets: rows.map(toAssetView), availability, totals: assetTotals(rows), estimates };
}
