import type { ModelSpec } from "@/lib/ai/models";
import type { TokenUsage } from "@/lib/billing/pricing";

/**
 * Token accounting for one run, across every model the router used.
 *
 * `RunUsage` is the typed record other parts of the app persist and show
 * (usage history, cost estimates). Raw provider numbers are kept as they
 * came back; `billable` folds caching and helper models into input/output
 * tokens of the run's selected model at list price, which is what
 * finishRun charges sparks for.
 */

export type ModelUsage = {
  calls: number;
  /** All prompt tokens, cached or not. */
  inputTokens: number;
  /** Prompt tokens read from the provider's prompt cache. */
  cacheReadTokens: number;
  /** Prompt tokens written to the provider's prompt cache. */
  cacheWriteTokens: number;
  outputTokens: number;
  reasoningTokens: number;
};

export type RunUsage = {
  /** Keyed by catalog model id. */
  byModel: Record<string, ModelUsage>;
  /** Per-task call counts (code, plan, summary, review). */
  byTask: Record<string, number>;
  total: ModelUsage;
};

/** The usage shape the AI SDK reports per step (v7 LanguageModelUsage, loosely typed). */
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

/** Records one model call. Mutates and returns `run`. */
export function recordUsage(run: RunUsage, modelId: string, task: string, usage: SdkUsage): RunUsage {
  run.byModel[modelId] ??= empty();
  add(run.byModel[modelId], usage);
  add(run.total, usage);
  run.byTask[task] = (run.byTask[task] ?? 0) + 1;
  return run;
}

/**
 * Provider cache pricing relative to the base input price. Anthropic: reads
 * 0.1x, 5-minute writes 1.25x. OpenAI: cached reads 0.1x on current models,
 * no write surcharge. OpenRouter passes through the upstream's pricing; we
 * use the conservative "no discount" rule there.
 */
export const CACHE_RATES: Record<ModelSpec["provider"], { read: number; write: number }> = {
  anthropic: { read: 0.1, write: 1.25 },
  openai: { read: 0.1, write: 1 },
  openrouter: { read: 1, write: 1 },
};

/** Input tokens at base price that cost the same as this usage's prompt tokens. */
export function effectiveInputTokens(spec: ModelSpec, usage: ModelUsage): number {
  const rates = CACHE_RATES[spec.provider];
  const plain = Math.max(0, usage.inputTokens - usage.cacheReadTokens - usage.cacheWriteTokens);
  return plain + usage.cacheReadTokens * rates.read + usage.cacheWriteTokens * rates.write;
}

/**
 * Folds everything into token counts of the selected model, so the existing
 * per-run billing (finishRun(spec, usage)) charges exactly the list-price
 * cost of all calls. Helper calls are converted by price ratio.
 */
export function billableUsage(run: RunUsage, selected: ModelSpec, specs: (id: string) => ModelSpec | undefined): TokenUsage {
  let input = 0;
  let output = 0;
  for (const [id, usage] of Object.entries(run.byModel)) {
    const spec = specs(id) ?? selected;
    const inTokens = effectiveInputTokens(spec, usage);
    input += selected.price.input > 0 ? (inTokens * spec.price.input) / selected.price.input : 0;
    output += selected.price.output > 0 ? (usage.outputTokens * spec.price.output) / selected.price.output : 0;
  }
  return { inputTokens: Math.ceil(input), outputTokens: Math.ceil(output) };
}

/**
 * Rough token estimate for text we are about to send (budgets and the
 * benchmark). About 3.6 characters per token for code-heavy English with
 * Claude/GPT tokenizers; good to within ~10% on our prompts.
 */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 3.6);
}
