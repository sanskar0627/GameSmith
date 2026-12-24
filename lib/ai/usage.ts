import type { TokenUsage } from "@/lib/billing/pricing";

import { requestCostMicroUsd } from "./cost";
import type { ModelSpec } from "./models";

/**
 * Adds one model step to a run's running total. Feed it each `finish-step`
 * stream part (AI SDK v7). Each step is priced on its own, so long-context
 * rates and cache discounts are applied exactly as the provider bills them.
 */

type StepUsage = {
  inputTokens?: number;
  outputTokens?: number;
  inputTokenDetails?: { cacheReadTokens?: number; cacheWriteTokens?: number };
  outputTokenDetails?: { reasoningTokens?: number };
};

type StepLike = {
  usage?: StepUsage;
  providerMetadata?: Record<string, unknown> | undefined;
};

const n = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0);

/** OpenRouter reports the real charge (USD) under providerMetadata.openrouter.usage.cost. */
function reportedCostUsd(metadata: StepLike["providerMetadata"]): number | undefined {
  const usage = (metadata?.openrouter as { usage?: { cost?: unknown } } | undefined)?.usage;
  return typeof usage?.cost === "number" && Number.isFinite(usage.cost) && usage.cost >= 0 ? usage.cost : undefined;
}

export function accumulateUsage(total: TokenUsage, step: StepLike, spec: Pick<ModelSpec, "price" | "longContext">) {
  const usage = step.usage;
  const input = n(usage?.inputTokens);
  const output = n(usage?.outputTokens);
  const cacheRead = n(usage?.inputTokenDetails?.cacheReadTokens);
  const cacheWrite = n(usage?.inputTokenDetails?.cacheWriteTokens);

  total.inputTokens += input;
  total.outputTokens += output;
  total.cacheReadTokens = (total.cacheReadTokens ?? 0) + cacheRead;
  total.cacheWriteTokens = (total.cacheWriteTokens ?? 0) + cacheWrite;
  total.reasoningTokens = (total.reasoningTokens ?? 0) + n(usage?.outputTokenDetails?.reasoningTokens);
  total.costMicroUsd =
    (total.costMicroUsd ?? 0) +
    requestCostMicroUsd(spec, { inputTokens: input, outputTokens: output, cacheReadTokens: cacheRead, cacheWriteTokens: cacheWrite });

  const reported = reportedCostUsd(step.providerMetadata);
  if (reported !== undefined) {
    total.reportedCostMicroUsd = (total.reportedCostMicroUsd ?? 0) + Math.round(reported * 1_000_000);
  }
}
