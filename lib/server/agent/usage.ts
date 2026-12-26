import type { ModelSpec } from "@/lib/ai/models";

export type ModelUsage = {
  calls: number;
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  reasoningTokens: number;
};

export type RunUsage = {
  byModel: Record<string, ModelUsage>;
  byTask: Record<string, number>;
  total: ModelUsage;
};

export type SdkUsage =
  | {
      inputTokens?: number;
      outputTokens?: number;
      inputTokenDetails?: { noCacheTokens?: number; cacheReadTokens?: number; cacheWriteTokens?: number };
      outputTokenDetails?: { reasoningTokens?: number };
    }
  | undefined;

const empty = (): ModelUsage => ({
  calls: 0,
  inputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  outputTokens: 0,
  reasoningTokens: 0,
});

export function emptyRunUsage(): RunUsage {
  return { byModel: {}, byTask: {}, total: empty() };
}

function add(into: ModelUsage, usage: SdkUsage) {
  into.calls += 1;
  into.inputTokens += usage?.inputTokens ?? 0;
  into.cacheReadTokens += usage?.inputTokenDetails?.cacheReadTokens ?? 0;
  into.cacheWriteTokens += usage?.inputTokenDetails?.cacheWriteTokens ?? 0;
  into.outputTokens += usage?.outputTokens ?? 0;
  into.reasoningTokens += usage?.outputTokenDetails?.reasoningTokens ?? 0;
}

export function recordUsage(run: RunUsage, modelId: string, task: string, usage: SdkUsage): RunUsage {
  run.byModel[modelId] ??= empty();
  add(run.byModel[modelId], usage);
  add(run.total, usage);
  run.byTask[task] = (run.byTask[task] ?? 0) + 1;
  return run;
}

export function usageFromError(error: unknown): SdkUsage | null {
  const usage = (error as { usage?: unknown } | null)?.usage;
  return usage && typeof usage === "object" ? (usage as SdkUsage) : null;
}

export const CACHE_RATES: Record<ModelSpec["provider"], { read: number; write: number }> = {
  anthropic: { read: 0.1, write: 1.25 },
  openai: { read: 0.1, write: 1 },
  openrouter: { read: 1, write: 1 },
};

export function effectiveInputTokens(spec: ModelSpec, usage: ModelUsage): number {
  const rates = CACHE_RATES[spec.provider];
  const plain = Math.max(0, usage.inputTokens - usage.cacheReadTokens - usage.cacheWriteTokens);
  return plain + usage.cacheReadTokens * rates.read + usage.cacheWriteTokens * rates.write;
}

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 3.6);
}
