/**
 * Model catalog. Safe to import from client components: no secrets here.
 *
 * Prices are list prices in micro-USD per million tokens (integers, so
 * billing math in Phase 6 never touches floats). Review them in every PR
 * that edits this file; sources are noted per provider.
 */

export const PROVIDERS = ["anthropic", "openai", "openrouter", "fal"] as const;
export type ProviderId = (typeof PROVIDERS)[number];
/** Providers that run the coding agent. Fal makes game assets, not chat. */
export type ChatProviderId = Exclude<ProviderId, "fal">;

export type ProviderInfo = {
  id: ProviderId;
  label: string;
  role: "chat" | "assets";
  /** Where users create a key. */
  keysUrl: string;
  /** Where users add credit or raise limits. */
  billingUrl: string;
  /** Usual key prefixes, to catch a key pasted into the wrong provider. */
  keyPrefixes: readonly string[];
};

export const PROVIDER_INFO: Record<ProviderId, ProviderInfo> = {
  anthropic: {
    id: "anthropic",
    label: "Anthropic",
    role: "chat",
    keysUrl: "https://platform.claude.com/settings/keys",
    billingUrl: "https://platform.claude.com/settings/billing",
    keyPrefixes: ["sk-ant-"],
  },
  openai: {
    id: "openai",
    label: "OpenAI",
    role: "chat",
    keysUrl: "https://platform.openai.com/api-keys",
    billingUrl: "https://platform.openai.com/settings/organization/billing/overview",
    keyPrefixes: ["sk-"],
  },
  openrouter: {
    id: "openrouter",
    label: "OpenRouter",
    role: "chat",
    keysUrl: "https://openrouter.ai/settings/keys",
    billingUrl: "https://openrouter.ai/settings/credits",
    keyPrefixes: ["sk-or-"],
  },
  fal: {
    id: "fal",
    label: "Fal",
    role: "assets",
    keysUrl: "https://fal.ai/dashboard/keys",
    billingUrl: "https://fal.ai/dashboard/billing",
    keyPrefixes: [],
  },
};

/** $ per million tokens, as integer micro-USD. */
const usd = (dollars: number) => Math.round(dollars * 1_000_000);

/** List prices in micro-USD per million tokens. */
export type TokenPrices = {
  input: number;
  output: number;
  /** Cache hits. Missing = the provider does not discount cached input. */
  cacheRead?: number;
  /** Writing to the prompt cache (Anthropic: 5 minute TTL). Missing = billed as plain input. */
  cacheWrite?: number;
};

export type ModelSpec = {
  /** Catalog id stored on games and runs: `<provider>/<provider model id>`. */
  id: string;
  provider: ChatProviderId;
  /** The id sent to the provider API. */
  apiId: string;
  label: string;
  blurb: string;
  contextWindow: number;
  maxOutput: number;
  price: TokenPrices;
  /** Higher prices for a whole request once its prompt exceeds `above` input tokens (cache reads and writes count). */
  longContext?: TokenPrices & { above: number };
  vision: boolean;
  /** Offered on platform keys and paid with sparks. Otherwise BYOK only. */
  credits: boolean;
  /** A model the user added themselves (OpenRouter), priced from the provider's live catalog. */
  custom?: boolean;
};

export const MODELS: readonly ModelSpec[] = [
  // Anthropic. Source: platform.claude.com/docs/en/about-claude/models/overview and
  // /about-claude/pricing (checked 2026-12-24). Cache writes are the 5 minute rate (1.25x).
  {
    id: "anthropic/claude-sonnet-5-6",
    provider: "anthropic",
    apiId: "claude-sonnet-5-6",
    label: "Claude Sonnet 5.6",
    blurb: "Balanced. The default for building games.",
    contextWindow: 1_000_000,
    maxOutput: 128_000,
    price: { input: usd(2), output: usd(10), cacheRead: usd(0.1), cacheWrite: usd(2.5) },
    vision: true,
    credits: true,
  },
  {
    id: "anthropic/claude-opus-5-6",
    provider: "anthropic",
    apiId: "claude-opus-5-6",
    label: "Claude Opus 5.6",
    blurb: "Strongest reasoning for big, tricky games.",
    contextWindow: 1_000_000,
    maxOutput: 128_000,
    price: { input: usd(4), output: usd(20), cacheRead: usd(0.2), cacheWrite: usd(5) },
    vision: true,
    credits: true,
  },
  {
    id: "anthropic/claude-haiku-5-5",
    provider: "anthropic",
    apiId: "claude-haiku-5-5",
    label: "Claude Haiku 5.5",
    blurb: "Fast and cheap for small tweaks.",
    contextWindow: 1_000_000,
    maxOutput: 128_000,
    price: { input: usd(0.1), output: usd(0.5), cacheRead: usd(0.01), cacheWrite: usd(0.125) },
    longContext: { above: 100_000, input: usd(0.5), output: usd(2.5), cacheRead: usd(0.05), cacheWrite: usd(0.625) },
    vision: true,
    credits: true,
  },
  {
    id: "anthropic/claude-fable-5-2",
    provider: "anthropic",
    apiId: "claude-fable-5-2",
    label: "Claude Fable 5.2",
    blurb: "Top tier. Bring your own Anthropic key.",
    contextWindow: 1_000_000,
    maxOutput: 128_000,
    price: { input: usd(8), output: usd(40), cacheRead: usd(0.2), cacheWrite: usd(10) },
    vision: true,
    credits: false,
  },
  // OpenAI. Source: developers.openai.com/api/docs/models and /pricing (checked 2026-12-24).
  // Above 272K input tokens (cached input included) the long rates apply to the whole request.
  // OpenAI does not charge for cache writes.
  {
    id: "openai/gpt-6.2-sol",
    provider: "openai",
    apiId: "gpt-6.2-sol",
    label: "GPT-6.2 Sol",
    blurb: "OpenAI's balanced model for coding and agents.",
    contextWindow: 1_050_000,
    maxOutput: 128_000,
    price: { input: usd(2), output: usd(10), cacheRead: usd(0.1) },
    longContext: { above: 272_000, input: usd(4), output: usd(15), cacheRead: usd(0.2) },
    vision: true,
    credits: true,
  },
  {
    id: "openai/gpt-6.1-terra",
    provider: "openai",
    apiId: "gpt-6.1-terra",
    label: "GPT-6.1 Terra",
    blurb: "Fast and efficient, good with visuals.",
    contextWindow: 1_050_000,
    maxOutput: 128_000,
    price: { input: usd(1), output: usd(5), cacheRead: usd(0.05) },
    longContext: { above: 272_000, input: usd(2), output: usd(7.5), cacheRead: usd(0.1) },
    vision: true,
    credits: true,
  },
  {
    id: "openai/gpt-6-luna",
    provider: "openai",
    apiId: "gpt-6-luna",
    label: "GPT-6 Luna",
    blurb: "Cheapest. Fine for small, focused edits.",
    contextWindow: 1_050_000,
    maxOutput: 128_000,
    price: { input: usd(0.1), output: usd(0.5), cacheRead: usd(0.01) },
    longContext: { above: 272_000, input: usd(0.2), output: usd(0.75), cacheRead: usd(0.02) },
    vision: true,
    credits: true,
  },
  {
    id: "openai/gpt-6.3-astra",
    provider: "openai",
    apiId: "gpt-6.3-astra",
    label: "GPT-6.3 Astra",
    blurb: "Top tier. Bring your own OpenAI key.",
    contextWindow: 1_050_000,
    maxOutput: 128_000,
    price: { input: usd(8), output: usd(40), cacheRead: usd(0.4) },
    longContext: { above: 272_000, input: usd(16), output: usd(60), cacheRead: usd(0.8) },
    vision: true,
    credits: false,
  },
  // OpenRouter. Source: openrouter.ai/api/v1/models (checked 2026-12-24). Prices vary
  // by upstream; these are the listed prices. Any other OpenRouter model can be added
  // as a custom model and is priced live from the same API.
  {
    id: "openrouter/google/gemini-4-neon",
    provider: "openrouter",
    apiId: "google/gemini-4-neon",
    label: "Gemini 4 Neon",
    blurb: "Google's coding and agent model. Via OpenRouter.",
    contextWindow: 1_048_576,
    maxOutput: 65_536,
    price: { input: usd(3), output: usd(15), cacheRead: usd(0.15) },
    vision: true,
    credits: true,
  },
  {
    id: "openrouter/x-ai/grok-4.7",
    provider: "openrouter",
    apiId: "x-ai/grok-4.7",
    label: "Grok 4.7",
    blurb: "Strong at long coding runs. Via OpenRouter.",
    contextWindow: 500_000,
    maxOutput: 64_000,
    price: { input: usd(2), output: usd(6), cacheRead: usd(0.5) },
    longContext: { above: 200_000, input: usd(4), output: usd(12), cacheRead: usd(1) },
    vision: true,
    credits: true,
  },
  {
    id: "openrouter/moonshotai/kimi-k3.1-pro",
    provider: "openrouter",
    apiId: "moonshotai/kimi-k3.1-pro",
    label: "Kimi K3.1 Pro",
    blurb: "Open weights, long coding runs. Via OpenRouter.",
    contextWindow: 1_048_576,
    maxOutput: 64_000,
    price: { input: usd(0.3), output: usd(8), cacheRead: usd(0.15) },
    vision: true,
    credits: true,
  },
  {
    id: "openrouter/deepseek/deepseek-v4.1-flash",
    provider: "openrouter",
    apiId: "deepseek/deepseek-v4.1-flash",
    label: "DeepSeek V4.1 Flash",
    blurb: "Open weights, very cheap. Via OpenRouter.",
    contextWindow: 1_048_576,
    maxOutput: 64_000,
    price: { input: usd(0.13), output: usd(0.59), cacheRead: usd(0.002) },
    vision: true,
    credits: true,
  },
];

export const DEFAULT_MODEL_ID = "anthropic/claude-sonnet-5-6";

/**
 * Retired catalog ids still stored on games and runs, mapped to the model that
 * replaced them at the same or lower price. They resolve, but are never offered.
 */
export const MODEL_ALIASES: Readonly<Record<string, string>> = {
  "anthropic/claude-sonnet-5-5": "anthropic/claude-sonnet-5-6",
  "anthropic/claude-opus-5-5": "anthropic/claude-opus-5-6",
  "anthropic/claude-fable-5-1": "anthropic/claude-fable-5-2",
  "openai/gpt-6.1-sol": "openai/gpt-6.2-sol",
  "openai/gpt-6-astra": "openai/gpt-6.3-astra",
};

const BY_ID = new Map(MODELS.map((m) => [m.id, m]));

/** A catalog model by id (aliases of retired models included). Custom models are resolved on the server. */
export function getModel(id: string | null | undefined): ModelSpec | undefined {
  if (!id) return undefined;
  return BY_ID.get(id) ?? BY_ID.get(MODEL_ALIASES[id] ?? "");
}

/**
 * OpenRouter model ids look like `vendor/model` with an optional `:variant`
 * (`:free`, `:nitro`). Checked before any lookup so junk never reaches the API.
 */
const OPENROUTER_ID = /^[a-z0-9][a-z0-9._-]{0,63}\/[a-z0-9][a-z0-9._-]{0,95}(:[a-z0-9-]{1,32})?$/;

export function isOpenRouterModelId(apiId: unknown): apiId is string {
  return typeof apiId === "string" && OPENROUTER_ID.test(apiId);
}

/** Catalog id of a custom OpenRouter model. */
export function customModelId(apiId: string): string {
  return `openrouter/${apiId}`;
}

/** The OpenRouter model id inside a catalog id, if it has that shape. */
export function openRouterApiId(id: string): string | null {
  if (!id.startsWith("openrouter/")) return null;
  const apiId = id.slice("openrouter/".length);
  return isOpenRouterModelId(apiId) ? apiId : null;
}

/**
 * Can be stored on a game: a catalog model, a retired alias, or the shape of a
 * custom OpenRouter model. Whether this user can run it is decided per run on
 * the server (lib/server/ai/access.ts).
 */
export function isModelId(value: unknown): value is string {
  return typeof value === "string" && (!!getModel(value) || openRouterApiId(value) !== null);
}

/** A game's model, falling back to the default when unset or retired from the catalog. */
export function modelOrDefault(id: string | null | undefined): ModelSpec {
  return getModel(id) ?? BY_ID.get(DEFAULT_MODEL_ID)!;
}

const LIGHT_OUTPUT_PRICE = usd(1);

export function stepClass(spec: Pick<ModelSpec, "price">): "standard" | "light" {
  return spec.price.output <= LIGHT_OUTPUT_PRICE ? "light" : "standard";
}

/** How a model can be used by a given user right now. */
export type ModelAccess =
  | { kind: "byok" }
  | { kind: "credits" }
  | { kind: "locked"; reason: "needs-key" | "platform-unavailable" };

/** What the model picker needs. Serializable, computed on the server. */
export type ModelOption = {
  id: string;
  provider: ChatProviderId;
  label: string;
  blurb: string;
  access: ModelAccess;
  /** Cost of one message on this model, from typical runs (lib/ai/cost.ts). */
  estimate: RunEstimates;
  custom?: boolean;
};

export type RunEstimates = { firstBuild: RunEstimate; edit: RunEstimate };

/** Expected cost of one agent message, low to high, from typical token counts. */
export type RunEstimate = {
  /** micro-USD at list price. */
  lowMicroUsd: number;
  highMicroUsd: number;
  lowSparks: number;
  highSparks: number;
  /** "history" once enough real runs exist to measure, else built-in defaults. */
  basis: "history" | "default";
};

/**
 * The model to preselect: `preferred` when the user can run it, otherwise
 * the default, otherwise the first usable option. Falls back to `preferred`
 * (or the default) when nothing is usable, so the picker still shows a choice.
 */
export function pickInitialModel(options: ModelOption[], preferred?: string | null): string {
  const canonical = (id: string | null | undefined) => (id ? (getModel(id)?.id ?? id) : id);
  const usable = (id: string | null | undefined) =>
    options.find((o) => o.id === canonical(id) && o.access.kind !== "locked")?.id;
  return (
    usable(preferred) ??
    usable(DEFAULT_MODEL_ID) ??
    options.find((o) => o.access.kind !== "locked")?.id ??
    getModel(preferred)?.id ??
    DEFAULT_MODEL_ID
  );
}
