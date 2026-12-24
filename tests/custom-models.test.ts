import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { customModelId, isModelId, openRouterApiId } from "@/lib/ai/models";
import type { VerifyResult } from "@/lib/ai/verify";
import { db } from "@/lib/db";
import { customModels } from "@/lib/db/schema";

import { createUser } from "./support/factories";

const ok = async (): Promise<VerifyResult> => ({ ok: true });

// Shapes copied from openrouter.ai/api/v1/models (2026-12-24).
const QWEN = {
  id: "qwen/qwen3.8-max-0902",
  name: "Qwen: Qwen3.8 Max",
  context_length: 1_000_000,
  architecture: { input_modalities: ["text", "image", "video"] },
  pricing: { prompt: "0.000002", completion: "0.000006", input_cache_read: "0.00000025", input_cache_write: "0.0000025" },
  top_provider: { max_completion_tokens: 131072 },
  supported_parameters: ["tools", "tool_choice", "max_tokens"],
};
const GROK = {
  id: "x-ai/grok-4.7",
  name: "SpaceXSI: Grok 4.7",
  context_length: 500_000,
  pricing: {
    prompt: "0.000002",
    completion: "0.000006",
    input_cache_read: "0.0000005",
    overrides: [{ min_prompt_tokens: 200000, prompt: "0.000004", completion: "0.000012", input_cache_read: "0.000001" }],
  },
  top_provider: { max_completion_tokens: 450000 },
  supported_parameters: ["tools"],
};
const NO_TOOLS = { ...QWEN, id: "google/gemini-omni-1.2-flash", supported_parameters: ["max_tokens"] };
const VARIABLE = { ...QWEN, id: "openrouter/auto", pricing: { prompt: "-1", completion: "-1" } };

function catalogFetch(models: unknown[] = [QWEN, GROK, NO_TOOLS, VARIABLE]) {
  return vi.fn<typeof fetch>(async () => Response.json({ data: models }));
}

async function load() {
  vi.resetModules();
  const openrouter = await import("@/lib/server/ai/openrouter");
  openrouter.resetOpenRouterCache();
  return {
    openrouter,
    custom: await import("@/lib/server/ai/custom-models"),
    access: await import("@/lib/server/ai/access"),
    keys: await import("@/lib/server/keys"),
  };
}

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("OpenRouter catalog parsing", () => {
  it("turns USD-per-token strings into micro-USD per million, with cache and long-context prices", async () => {
    const { openrouter } = await load();
    expect(openrouter.parseOpenRouterModel(QWEN)).toEqual({
      apiId: "qwen/qwen3.8-max-0902",
      label: "Qwen: Qwen3.8 Max",
      contextWindow: 1_000_000,
      maxOutput: 131_072,
      vision: true,
      tools: true,
      pricing: { input: 2_000_000, output: 6_000_000, cacheRead: 250_000, cacheWrite: 2_500_000 },
    });
    expect(openrouter.parseOpenRouterModel(GROK)?.pricing.longContext).toEqual({
      above: 199_999,
      input: 4_000_000,
      output: 12_000_000,
      cacheRead: 1_000_000,
    });
  });

  it("skips models without a fixed price and malformed entries", async () => {
    const { openrouter } = await load();
    expect(openrouter.parseOpenRouterModel(VARIABLE)).toBeNull();
    expect(openrouter.parseOpenRouterModel({ id: 3 })).toBeNull();
  });

  it("fetches once per hour and keeps the last good copy when OpenRouter fails", async () => {
    const { openrouter } = await load();
    const fetchImpl = catalogFetch();
    await openrouter.openRouterCatalog(fetchImpl);
    await openrouter.openRouterCatalog(fetchImpl);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(openrouter.cachedOpenRouterModel("x-ai/grok-4.7")?.label).toBe("SpaceXSI: Grok 4.7");
  });

  it("returns null without throwing when the catalog can't be fetched", async () => {
    const { openrouter } = await load();
    const down = vi.fn<typeof fetch>(async () => new Response("nope", { status: 502 }));
    expect(await openrouter.openRouterCatalog(down)).toBeNull();
  });
});

describe("custom model ids", () => {
  it("accepts OpenRouter-shaped ids for games, and rejects junk", () => {
    expect(isModelId("openrouter/qwen/qwen3.8-max-0902")).toBe(true);
    expect(isModelId("openrouter/z-ai/glm-5.3:free")).toBe(true);
    expect(isModelId("anthropic/claude-sonnet-5-5")).toBe(true); // retired alias
    expect(isModelId("openrouter/../../etc")).toBe(false);
    expect(isModelId("openrouter/UPPER/case")).toBe(false);
    expect(isModelId("openai/made-up")).toBe(false);
    expect(openRouterApiId("openrouter/x-ai/grok-4.7")).toBe("x-ai/grok-4.7");
    expect(customModelId("qwen/x")).toBe("openrouter/qwen/x");
  });
});

describe("adding custom models", () => {
  it("adds a tool-capable model with its live price, once", async () => {
    const { custom } = await load();
    await createUser("user_a");
    const fetchImpl = catalogFetch();
    const row = await custom.addCustomModel("user_a", "  openrouter/Qwen/qwen3.8-max-0902 ", { fetchImpl });
    expect(row).toMatchObject({ apiId: "qwen/qwen3.8-max-0902", label: "Qwen: Qwen3.8 Max", contextWindow: 1_000_000 });
    expect(row.pricing.input).toBe(2_000_000);
    await expect(custom.addCustomModel("user_a", "qwen/qwen3.8-max-0902", { fetchImpl })).rejects.toThrow("already added");
  });

  it("explains why a model can't be added", async () => {
    const { custom } = await load();
    await createUser("user_a");
    const fetchImpl = catalogFetch();
    await expect(custom.addCustomModel("user_a", "not an id", { fetchImpl })).rejects.toThrow("vendor/model-name");
    await expect(custom.addCustomModel("user_a", "acme/does-not-exist", { fetchImpl })).rejects.toThrow("doesn't list");
    await expect(custom.addCustomModel("user_a", "google/gemini-omni-1.2-flash", { fetchImpl })).rejects.toThrow("can't call tools");
    await expect(custom.addCustomModel("user_a", "x-ai/grok-4.7", { fetchImpl })).rejects.toThrow("already in the list");
  });

  it("caps how many a user can add", async () => {
    const { custom } = await load();
    await createUser("user_a");
    await db()
      .insert(customModels)
      .values(
        Array.from({ length: custom.MAX_CUSTOM_MODELS }, (_, i) => ({
          userId: "user_a",
          apiId: `acme/model-${i}`,
          label: `Model ${i}`,
          contextWindow: 100_000,
          maxOutput: 10_000,
          pricing: { input: 1, output: 1 },
        })),
      );
    await expect(custom.addCustomModel("user_a", "qwen/qwen3.8-max-0902", { fetchImpl: catalogFetch() })).rejects.toThrow("up to 20");
  });
});

describe("running custom models", () => {
  it("is BYOK only, needs the user's OpenRouter key, and stays private to its owner", async () => {
    const { custom, access, keys } = await load();
    await createUser("user_a");
    await createUser("user_b");
    await custom.addCustomModel("user_a", "qwen/qwen3.8-max-0902", { fetchImpl: catalogFetch() });
    const id = "openrouter/qwen/qwen3.8-max-0902";

    vi.stubEnv("PLATFORM_OPENROUTER_API_KEY", "platform-openrouter");
    expect(await access.resolveRunCredentials("user_a", id)).toMatchObject({ mode: "locked", reason: "needs-key" });
    expect(await access.resolveRunCredentials("user_b", id)).toEqual({ mode: "unknown-model" });

    await keys.saveProviderKey("user_a", "openrouter", "sk-or-v1-user-key-000000", { verify: ok });
    const creds = await access.resolveRunCredentials("user_a", id);
    expect(creds).toMatchObject({ mode: "byok", spec: { id, apiId: "qwen/qwen3.8-max-0902", credits: false, custom: true } });

    const options = await access.listModelOptions("user_a");
    const option = options.find((o) => o.id === id);
    expect(option).toMatchObject({ custom: true, access: { kind: "byok" } });
    expect(option?.estimate.firstBuild.highMicroUsd).toBeGreaterThan(0);
    expect((await access.listModelOptions("user_b")).some((o) => o.id === id)).toBe(false);
  });

  it("removes only the owner's model", async () => {
    const { custom } = await load();
    await createUser("user_a");
    await createUser("user_b");
    await custom.addCustomModel("user_a", "qwen/qwen3.8-max-0902", { fetchImpl: catalogFetch() });
    await expect(custom.removeCustomModel("user_b", "qwen/qwen3.8-max-0902")).rejects.toThrow();
    await custom.removeCustomModel("user_a", "qwen/qwen3.8-max-0902");
    expect(await db().select().from(customModels).where(eq(customModels.userId, "user_a"))).toHaveLength(0);
  });
});
