import "server-only";

import { and, asc, eq } from "drizzle-orm";

import { customModelId, getModel, isOpenRouterModelId, openRouterApiId, type ModelSpec } from "@/lib/ai/models";
import { db, type Executor } from "@/lib/db";
import { customModels, type CustomModelRow } from "@/lib/db/schema";

import { cachedOpenRouterModel, findOpenRouterModel } from "./openrouter";

/**
 * Custom OpenRouter models: any model id from OpenRouter's catalog, added by
 * the user. Always paid with the user's own OpenRouter key (never sparks),
 * because their price is set by OpenRouter, not by us.
 */

export const MAX_CUSTOM_MODELS = 20;

export class CustomModelError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CustomModelError";
  }
}

export function specFromCustomModel(row: CustomModelRow): ModelSpec {
  // Prefer today's price when we have it cached; the stored snapshot otherwise.
  const live = cachedOpenRouterModel(row.apiId);
  const pricing = live?.pricing ?? row.pricing;
  const { longContext, ...price } = pricing;
  return {
    id: customModelId(row.apiId),
    provider: "openrouter",
    apiId: row.apiId,
    label: row.label,
    blurb: "Your custom model. Via OpenRouter.",
    contextWindow: live?.contextWindow ?? row.contextWindow,
    maxOutput: live?.maxOutput ?? row.maxOutput,
    price,
    longContext,
    vision: live?.vision ?? row.vision,
    credits: false,
    custom: true,
  };
}

export async function listCustomModels(userId: string, database: Executor = db()): Promise<CustomModelRow[]> {
  return database
    .select()
    .from(customModels)
    .where(eq(customModels.userId, userId))
    .orderBy(asc(customModels.createdAt));
}

/** The user's custom model behind a catalog id, or undefined. */
export async function findCustomModel(userId: string, modelId: string, database: Executor = db()) {
  const apiId = openRouterApiId(modelId);
  if (!apiId) return undefined;
  const [row] = await database
    .select()
    .from(customModels)
    .where(and(eq(customModels.userId, userId), eq(customModels.provider, "openrouter"), eq(customModels.apiId, apiId)))
    .limit(1);
  return row;
}

export async function addCustomModel(
  userId: string,
  rawApiId: string,
  options: { database?: Executor; fetchImpl?: typeof fetch } = {},
): Promise<CustomModelRow> {
  const database = options.database ?? db();
  const apiId = rawApiId.trim().replace(/^openrouter\//, "").toLowerCase();
  if (!isOpenRouterModelId(apiId)) {
    throw new CustomModelError("Use the model id from OpenRouter, like vendor/model-name.");
  }
  if (getModel(customModelId(apiId))) throw new CustomModelError("That model is already in the list.");

  const model = await findOpenRouterModel(apiId, options.fetchImpl);
  if (!model) {
    throw new CustomModelError("OpenRouter doesn't list that model. Check the id on openrouter.ai/models.");
  }
  if (!model.tools) {
    throw new CustomModelError("That model can't call tools, and Smith builds games through tools. Pick another one.");
  }

  const existing = await listCustomModels(userId, database);
  if (existing.some((m) => m.apiId === apiId)) throw new CustomModelError("You've already added that model.");
  if (existing.length >= MAX_CUSTOM_MODELS) {
    throw new CustomModelError(`You can add up to ${MAX_CUSTOM_MODELS} custom models. Remove one first.`);
  }

  const [row] = await database
    .insert(customModels)
    .values({
      userId,
      provider: "openrouter",
      apiId,
      label: model.label,
      contextWindow: model.contextWindow,
      maxOutput: model.maxOutput,
      vision: model.vision,
      pricing: model.pricing,
    })
    .onConflictDoNothing()
    .returning();
  if (!row) throw new CustomModelError("You've already added that model.");
  return row;
}

export async function removeCustomModel(userId: string, rawApiId: string, database: Executor = db()) {
  const removed = await database
    .delete(customModels)
    .where(and(eq(customModels.userId, userId), eq(customModels.apiId, rawApiId)))
    .returning({ id: customModels.id });
  if (removed.length === 0) throw new CustomModelError("That model isn't in your list.");
}
