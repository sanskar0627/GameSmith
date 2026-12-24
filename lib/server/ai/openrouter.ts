import "server-only";

import { z } from "zod";

import type { CustomModelPricing } from "@/lib/db/schema";

/**
 * OpenRouter's public model catalog (https://openrouter.ai/api/v1/models).
 * No key needed. Fetched at most once an hour per process, shared by every
 * caller, and kept on failure so a provider hiccup never blocks a run.
 */

export const OPENROUTER_MODELS_URL = "https://openrouter.ai/api/v1/models";
const TTL_MS = 60 * 60_000;
const RETRY_AFTER_FAILURE_MS = 60_000;
const FETCH_TIMEOUT_MS = 8_000;

export type OpenRouterModel = {
  apiId: string;
  label: string;
  contextWindow: number;
  maxOutput: number;
  vision: boolean;
  /** Tool calling is required: the agent works only through tools. */
  tools: boolean;
  pricing: CustomModelPricing;
};

// Prices are USD per token, as decimal strings ("0.000002").
const price = z.union([z.string(), z.number()]).transform((v) => Number(v));
const priceSet = z.object({
  prompt: price.optional(),
  completion: price.optional(),
  input_cache_read: price.optional(),
  input_cache_write: price.optional(),
});
const modelSchema = z.object({
  id: z.string(),
  name: z.string().optional(),
  context_length: z.number().nullish(),
  architecture: z.object({ input_modalities: z.array(z.string()).optional() }).partial().nullish(),
  pricing: priceSet.extend({ overrides: z.array(priceSet.extend({ min_prompt_tokens: z.number() })).optional() }),
  top_provider: z.object({ max_completion_tokens: z.number().nullish() }).partial().nullish(),
  supported_parameters: z.array(z.string()).nullish(),
});
const listSchema = z.object({ data: z.array(z.unknown()) });

/** USD per token -> integer micro-USD per million tokens. Rejects negative ("-1" means variable pricing). */
function perMillion(value: number | undefined): number | undefined {
  if (value === undefined || !Number.isFinite(value) || value < 0) return undefined;
  return Math.round(value * 1e12);
}

export function parseOpenRouterModel(raw: unknown): OpenRouterModel | null {
  const parsed = modelSchema.safeParse(raw);
  if (!parsed.success) return null;
  const m = parsed.data;
  const input = perMillion(m.pricing.prompt);
  const output = perMillion(m.pricing.completion);
  if (input === undefined || output === undefined) return null;

  const pricing: CustomModelPricing = { input, output };
  const cacheRead = perMillion(m.pricing.input_cache_read);
  const cacheWrite = perMillion(m.pricing.input_cache_write);
  if (cacheRead !== undefined) pricing.cacheRead = cacheRead;
  if (cacheWrite !== undefined && cacheWrite > 0) pricing.cacheWrite = cacheWrite;

  const override = m.pricing.overrides?.find((o) => o.min_prompt_tokens > 0);
  const longIn = perMillion(override?.prompt);
  const longOut = perMillion(override?.completion);
  if (override && longIn !== undefined && longOut !== undefined) {
    pricing.longContext = { above: override.min_prompt_tokens - 1, input: longIn, output: longOut };
    const r = perMillion(override.input_cache_read);
    const w = perMillion(override.input_cache_write);
    if (r !== undefined) pricing.longContext.cacheRead = r;
    if (w !== undefined && w > 0) pricing.longContext.cacheWrite = w;
  }

  const contextWindow = Math.max(1, Math.floor(m.context_length ?? 0)) || 8_192;
  const maxOutput = Math.min(contextWindow, Math.max(1, Math.floor(m.top_provider?.max_completion_tokens ?? 0)) || 16_384);
  return {
    apiId: m.id,
    label: (m.name ?? m.id).slice(0, 80),
    contextWindow,
    maxOutput,
    vision: m.architecture?.input_modalities?.includes("image") ?? false,
    tools: m.supported_parameters?.includes("tools") ?? false,
    pricing,
  };
}

type Cache = { at: number; models: Map<string, OpenRouterModel> };
let cache: Cache | null = null;
let failedAt = 0;
let inflight: Promise<Map<string, OpenRouterModel> | null> | null = null;

async function fetchCatalog(fetchImpl: typeof fetch): Promise<Map<string, OpenRouterModel> | null> {
  try {
    const response = await fetchImpl(OPENROUTER_MODELS_URL, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      cache: "no-store",
    });
    if (!response.ok) throw new Error(`status ${response.status}`);
    const body = listSchema.parse(await response.json());
    const models = new Map<string, OpenRouterModel>();
    for (const raw of body.data) {
      const model = parseOpenRouterModel(raw);
      if (model) models.set(model.apiId, model);
    }
    if (models.size === 0) throw new Error("empty catalog");
    cache = { at: Date.now(), models };
    return models;
  } catch (error) {
    failedAt = Date.now();
    console.warn(`[openrouter] model catalog fetch failed: ${error instanceof Error ? error.message : "unknown"}`);
    return cache?.models ?? null;
  }
}

/**
 * The catalog, fresh within an hour. Returns the last good copy (or null)
 * when OpenRouter can't be reached; retries at most once a minute.
 */
export async function openRouterCatalog(fetchImpl: typeof fetch = fetch): Promise<Map<string, OpenRouterModel> | null> {
  const now = Date.now();
  if (cache && now - cache.at < TTL_MS) return cache.models;
  if (now - failedAt < RETRY_AFTER_FAILURE_MS) return cache?.models ?? null;
  inflight ??= fetchCatalog(fetchImpl).finally(() => {
    inflight = null;
  });
  return inflight;
}

/** Cached copy only, never waits on the network. */
export function cachedOpenRouterModel(apiId: string): OpenRouterModel | undefined {
  return cache?.models.get(apiId);
}

export async function findOpenRouterModel(apiId: string, fetchImpl?: typeof fetch): Promise<OpenRouterModel | undefined> {
  return (await openRouterCatalog(fetchImpl))?.get(apiId);
}

/** Tests only. */
export function resetOpenRouterCache() {
  cache = null;
  failedAt = 0;
  inflight = null;
}
