import "server-only";

import { estimateRuns } from "@/lib/ai/cost";
import { isUsableKey, type ProviderKeySummary } from "@/lib/ai/keys";
import { getModel, MODELS, type ModelAccess, type ModelOption, type ModelSpec, type ProviderId } from "@/lib/ai/models";
import { sparksForCost } from "@/lib/billing/pricing";
import { db, type Executor } from "@/lib/db";
import { serverEnv } from "@/lib/env";
import { typicalRunProfiles } from "@/lib/server/billing/usage";
import { listProviderKeys, readProviderKey } from "@/lib/server/keys";

import { findCustomModel, listCustomModels, specFromCustomModel } from "./custom-models";
import { openRouterCatalog } from "./openrouter";

export function platformKey(provider: ProviderId): string | undefined {
  const env = serverEnv();
  switch (provider) {
    case "anthropic":
      return env.PLATFORM_ANTHROPIC_API_KEY;
    case "openai":
      return env.PLATFORM_OPENAI_API_KEY;
    case "openrouter":
      return env.PLATFORM_OPENROUTER_API_KEY;
    case "fal":
      return env.PLATFORM_FAL_KEY;
  }
}

export function decideAccess(
  spec: ModelSpec,
  savedKey: ProviderKeySummary | undefined,
  platformAvailable: boolean,
): ModelAccess {
  if (isUsableKey(savedKey)) return { kind: "byok" };
  if (spec.credits && platformAvailable) return { kind: "credits" };
  return { kind: "locked", reason: spec.credits ? "platform-unavailable" : "needs-key" };
}

export async function listModelOptions(userId: string, database: Executor = db()): Promise<ModelOption[]> {
  const [keyList, custom, profiles] = await Promise.all([
    listProviderKeys(userId, database),
    listCustomModels(userId, database),
    typicalRunProfiles(database),
  ]);
  const keys = new Map(keyList.map((k) => [k.provider, k]));
  const specs: ModelSpec[] = [...MODELS, ...custom.map(specFromCustomModel)];
  return specs.map((spec) => ({
    id: spec.id,
    provider: spec.provider,
    label: spec.label,
    blurb: spec.blurb,
    access: decideAccess(spec, keys.get(spec.provider), !!platformKey(spec.provider)),
    estimate: estimateRuns(spec, profiles, sparksForCost),
    ...(spec.custom ? { custom: true } : {}),
  }));
}

export async function resolveModelSpec(
  userId: string,
  modelId: string,
  database: Executor = db(),
): Promise<ModelSpec | undefined> {
  const spec = getModel(modelId);
  if (spec) return spec;
  const row = await findCustomModel(userId, modelId, database);
  if (!row) return undefined;
  await openRouterCatalog();
  return specFromCustomModel(row);
}

export type RunCredentials =
  | { mode: "byok"; spec: ModelSpec; apiKey: string }
  | { mode: "credits"; spec: ModelSpec; apiKey: string }
  | { mode: "locked"; spec: ModelSpec; reason: "needs-key" | "platform-unavailable" }
  | { mode: "unknown-model" };

export async function resolveRunCredentials(
  userId: string,
  modelId: string,
  database: Executor = db(),
): Promise<RunCredentials> {
  const spec = await resolveModelSpec(userId, modelId, database);
  if (!spec) return { mode: "unknown-model" };

  const own = await readProviderKey(userId, spec.provider, database);
  if (own) return { mode: "byok", spec, apiKey: own };

  const platform = platformKey(spec.provider);
  if (spec.credits && platform) return { mode: "credits", spec, apiKey: platform };
  return { mode: "locked", spec, reason: spec.credits ? "platform-unavailable" : "needs-key" };
}
