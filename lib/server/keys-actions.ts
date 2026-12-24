"use server";

import { refresh } from "next/cache";
import { z } from "zod";

import type { ProviderKeySummary } from "@/lib/ai/keys";
import { PROVIDER_INFO, PROVIDERS } from "@/lib/ai/models";
import { ensureUser } from "@/lib/server/users";

import { addCustomModel, CustomModelError, removeCustomModel } from "./ai/custom-models";
import {
  InvalidKeyError,
  KeyFormatError,
  KeyNotFoundError,
  removeProviderKey,
  reverifyProviderKey,
  saveProviderKey,
  setProviderKeyEnabled,
} from "./keys";
import { RateLimiter } from "./rate-limit";

/**
 * Settings > API keys. The raw key arrives here once, is verified and
 * encrypted, and is never sent back: results carry only a summary
 * (provider, last 4, status). Errors never include the key, and failures
 * are logged without the input.
 */

export type KeyActionResult<T> = { ok: true; data: T } | { ok: false; error: string };

const provider = z.enum(PROVIDERS, { error: "Unknown provider" });
// Each save or re-check makes one request to the provider; cap how fast anyone can probe keys.
const saves = new RateLimiter({ name: "key-save", limit: 10, windowMs: 10 * 60_000 });
// Cheap writes (toggle, remove, custom models) still get a ceiling.
const writes = new RateLimiter({ name: "key-write", limit: 60, windowMs: 10 * 60_000 });

/** A custom OpenRouter model as the settings page shows it. */
export type CustomModelSummary = { apiId: string; label: string; contextWindow: number; inputPrice: number; outputPrice: number };

async function run<T>(label: string, fn: (userId: string) => Promise<T>): Promise<KeyActionResult<T>> {
  const user = await ensureUser();
  try {
    return { ok: true, data: await fn(user.id) };
  } catch (error) {
    if (error instanceof KeyFormatError) return { ok: false, error: error.message };
    if (error instanceof KeyNotFoundError) return { ok: false, error: "There's no key saved for that provider." };
    if (error instanceof CustomModelError) return { ok: false, error: error.message };
    if (error instanceof z.ZodError) return { ok: false, error: error.issues[0]?.message ?? "Invalid input" };
    if (error instanceof RateLimited) return { ok: false, error: "Too many attempts. Try again in a few minutes." };
    // Log the failure kind only: the input may contain a key.
    console.error(`[keys] ${label} failed: ${error instanceof Error ? error.name : "unknown error"}`);
    return { ok: false, error: "Something went wrong. Try again." };
  }
}

class RateLimited extends Error {}

export async function saveKeyAction(providerInput: string, key: string): Promise<KeyActionResult<ProviderKeySummary>> {
  return run("save", async (userId) => {
    const id = provider.parse(providerInput);
    if (typeof key !== "string") throw new KeyFormatError("Paste your key.");
    if (!(await saves.take(userId))) throw new RateLimited();
    try {
      const summary = await saveProviderKey(userId, id, key);
      refresh();
      return summary;
    } catch (error) {
      if (error instanceof InvalidKeyError) {
        throw new KeyFormatError(
          `${PROVIDER_INFO[id].label} didn't accept that key. Check it was copied in full and is still active.`,
        );
      }
      throw error;
    }
  });
}

export async function removeKeyAction(providerInput: string): Promise<KeyActionResult<null>> {
  return run("remove", async (userId) => {
    if (!(await writes.take(userId))) throw new RateLimited();
    await removeProviderKey(userId, provider.parse(providerInput));
    refresh();
    return null;
  });
}

export async function setKeyEnabledAction(
  providerInput: string,
  enabled: boolean,
): Promise<KeyActionResult<ProviderKeySummary>> {
  return run("toggle", async (userId) => {
    if (!(await writes.take(userId))) throw new RateLimited();
    const summary = await setProviderKeyEnabled(
      userId,
      provider.parse(providerInput),
      z.boolean().parse(enabled),
    );
    refresh();
    return summary;
  });
}

/** Checks a saved key with the provider again. */
export async function reverifyKeyAction(providerInput: string): Promise<KeyActionResult<ProviderKeySummary>> {
  return run("reverify", async (userId) => {
    const id = provider.parse(providerInput);
    if (!(await saves.take(userId))) throw new RateLimited();
    const summary = await reverifyProviderKey(userId, id);
    refresh();
    return summary;
  });
}

const modelIdInput = z.string({ error: "Enter a model id" }).trim().min(3, "Enter a model id").max(200, "That id is too long");

export async function addCustomModelAction(apiIdInput: string): Promise<KeyActionResult<CustomModelSummary>> {
  return run("add-model", async (userId) => {
    const apiId = modelIdInput.parse(apiIdInput);
    if (!(await writes.take(userId))) throw new RateLimited();
    const row = await addCustomModel(userId, apiId);
    refresh();
    return {
      apiId: row.apiId,
      label: row.label,
      contextWindow: row.contextWindow,
      inputPrice: row.pricing.input,
      outputPrice: row.pricing.output,
    };
  });
}

export async function removeCustomModelAction(apiIdInput: string): Promise<KeyActionResult<null>> {
  return run("remove-model", async (userId) => {
    const apiId = modelIdInput.parse(apiIdInput);
    if (!(await writes.take(userId))) throw new RateLimited();
    await removeCustomModel(userId, apiId);
    refresh();
    return null;
  });
}
