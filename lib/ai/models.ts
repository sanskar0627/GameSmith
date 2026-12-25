export const PROVIDERS = ["anthropic", "openai", "openrouter", "fal"] as const;
export type ProviderId = (typeof PROVIDERS)[number];
export type ChatProviderId = Exclude<ProviderId, "fal">;

export type ProviderInfo = {
  id: ProviderId;
  label: string;
  role: "chat" | "assets";
  keysUrl: string;
  billingUrl: string;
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

const usd = (dollars: number) => Math.round(dollars * 1_000_000);

export type TokenPrices = {
  input: number;
  output: number;
  cacheRead?: number;
  cacheWrite?: number;
};

export type ModelSpec = {
  id: string;
  provider: ChatProviderId;
  apiId: string;
  label: string;
  blurb: string;
  contextWindow: number;
  maxOutput: number;
  price: TokenPrices;
  longContext?: TokenPrices & { above: number };
  vision: boolean;
  credits: boolean;
  custom?: boolean;
};

export const MODELS: readonly ModelSpec[] = [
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

export const LOW_BALANCE_MODEL_IDS: readonly string[] = [
  "anthropic/claude-haiku-5-5",
  "openrouter/deepseek/deepseek-v4.1-flash",
  "openai/gpt-6-luna",
];

export const MODEL_ALIASES: Readonly<Record<string, string>> = {
  "anthropic/claude-sonnet-5-5": "anthropic/claude-sonnet-5-6",
  "anthropic/claude-opus-5-5": "anthropic/claude-opus-5-6",
  "anthropic/claude-fable-5-1": "anthropic/claude-fable-5-2",
  "openai/gpt-6.1-sol": "openai/gpt-6.2-sol",
  "openai/gpt-6-astra": "openai/gpt-6.3-astra",
};

const BY_ID = new Map(MODELS.map((m) => [m.id, m]));

export function getModel(id: string | null | undefined): ModelSpec | undefined {
  if (!id) return undefined;
  return BY_ID.get(id) ?? BY_ID.get(MODEL_ALIASES[id] ?? "");
}

const OPENROUTER_ID = /^[a-z0-9][a-z0-9._-]{0,63}\/[a-z0-9][a-z0-9._-]{0,95}(:[a-z0-9-]{1,32})?$/;

export function isOpenRouterModelId(apiId: unknown): apiId is string {
  return typeof apiId === "string" && OPENROUTER_ID.test(apiId);
}

export function customModelId(apiId: string): string {
  return `openrouter/${apiId}`;
}

export function openRouterApiId(id: string): string | null {
  if (!id.startsWith("openrouter/")) return null;
  const apiId = id.slice("openrouter/".length);
  return isOpenRouterModelId(apiId) ? apiId : null;
}

export function isModelId(value: unknown): value is string {
  return typeof value === "string" && (!!getModel(value) || openRouterApiId(value) !== null);
}

export function modelOrDefault(id: string | null | undefined): ModelSpec {
  return getModel(id) ?? BY_ID.get(DEFAULT_MODEL_ID)!;
}

const LIGHT_OUTPUT_PRICE = usd(1);

export function stepClass(spec: Pick<ModelSpec, "price">): "standard" | "light" {
  return spec.price.output <= LIGHT_OUTPUT_PRICE ? "light" : "standard";
}

export type ModelAccess =
  | { kind: "byok" }
  | { kind: "credits" }
  | { kind: "locked"; reason: "needs-key" | "platform-unavailable" };

export type ModelOption = {
  id: string;
  provider: ChatProviderId;
  label: string;
  blurb: string;
  access: ModelAccess;
  estimate: RunEstimates;
  custom?: boolean;
};

export type RunEstimates = { firstBuild: RunEstimate; edit: RunEstimate };

export type RunEstimate = {
  lowMicroUsd: number;
  highMicroUsd: number;
  lowSparks: number;
  highSparks: number;
  basis: "history" | "default";
};

export function exceedsBalance(option: ModelOption, balance: number | null | undefined, kind: keyof RunEstimates = "firstBuild"): boolean {
  return option.access.kind === "credits" && typeof balance === "number" && option.estimate[kind].highSparks > balance;
}

export function cheaperFit(options: ModelOption[], balance: number, kind: keyof RunEstimates = "firstBuild"): ModelOption | null {
  const usable = options.filter((o) => o.access.kind !== "locked" && !exceedsBalance(o, balance, kind));
  const preferred = LOW_BALANCE_MODEL_IDS.map((id) => usable.find((o) => o.id === id)).find(Boolean);
  if (preferred) return preferred;
  return usable.filter((o) => o.access.kind === "credits").sort((a, b) => a.estimate[kind].highSparks - b.estimate[kind].highSparks)[0] ?? null;
}

export function pickInitialModel(options: ModelOption[], preferred?: string | null, balance?: number | null): string {
  const canonical = (id: string | null | undefined) => (id ? (getModel(id)?.id ?? id) : id);
  const usable = (id: string | null | undefined) =>
    options.find((o) => o.id === canonical(id) && o.access.kind !== "locked")?.id;
  const chosen = usable(preferred);
  if (chosen) return chosen;
  const base = usable(DEFAULT_MODEL_ID) ?? options.find((o) => o.access.kind !== "locked")?.id;
  const baseOption = options.find((o) => o.id === base);
  if (typeof balance === "number" && baseOption && exceedsBalance(baseOption, balance)) {
    const cheaper = cheaperFit(options, balance)?.id ?? LOW_BALANCE_MODEL_IDS.map((id) => usable(id)).find(Boolean);
    if (cheaper) return cheaper;
  }
  return base ?? getModel(preferred)?.id ?? DEFAULT_MODEL_ID;
}
