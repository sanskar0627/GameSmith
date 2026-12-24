import type { ModelSpec, RunEstimate, RunEstimates, TokenPrices } from "./models";

/**
 * Cost math for model calls. Safe on the client. Integers only: prices are
 * micro-USD per million tokens, results are micro-USD.
 *
 * `inputTokens` is the whole prompt, the way the AI SDK reports it: cache
 * reads and cache writes are part of it, not added on top.
 */

export type UsageTokens = {
  inputTokens: number;
  outputTokens: number;
  /** Part of inputTokens served from the prompt cache. */
  cacheReadTokens?: number;
  /** Part of inputTokens written to the prompt cache. */
  cacheWriteTokens?: number;
};

const whole = (n: number | undefined) => Math.max(0, Math.floor(n ?? 0));

/** The price table that applies to a request with this many prompt tokens. */
export function pricesFor(spec: Pick<ModelSpec, "price" | "longContext">, promptTokens: number): TokenPrices {
  return spec.longContext && promptTokens > spec.longContext.above ? spec.longContext : spec.price;
}

/**
 * List-price cost of one request in micro-USD, rounded up. Long-context rates
 * apply to the whole request when its prompt crosses the threshold (Anthropic,
 * OpenAI and OpenRouter all bill this way).
 */
export function requestCostMicroUsd(spec: Pick<ModelSpec, "price" | "longContext">, usage: UsageTokens): number {
  const input = whole(usage.inputTokens);
  const output = whole(usage.outputTokens);
  // Never let cache counts exceed the prompt they are part of.
  const cacheRead = Math.min(whole(usage.cacheReadTokens), input);
  const cacheWrite = Math.min(whole(usage.cacheWriteTokens), input - cacheRead);
  const plain = input - cacheRead - cacheWrite;
  const p = pricesFor(spec, input);
  const total =
    plain * p.input +
    cacheRead * (p.cacheRead ?? p.input) +
    cacheWrite * (p.cacheWrite ?? p.input) +
    output * p.output;
  return Math.ceil(total / 1_000_000);
}

export type RunKind = "template" | "scratch" | "edit";
export const RUN_KINDS: readonly RunKind[] = ["template", "scratch", "edit"];

export type RunProfile = {
  low: UsageTokens;
  high: UsageTokens;
  basis: RunEstimate["basis"];
};

export type RunProfiles = Record<RunKind, RunProfile>;

const tokens = (inputTokens: number, outputTokens: number, cacheShare: number): UsageTokens => ({
  inputTokens,
  outputTokens,
  cacheReadTokens: Math.round(inputTokens * cacheShare),
});

export const DEFAULT_RUN_PROFILES: RunProfiles = {
  template: { low: tokens(200_000, 15_000, 0.7), high: tokens(1_500_000, 60_000, 0.85), basis: "default" },
  scratch: { low: tokens(1_500_000, 50_000, 0.85), high: tokens(7_000_000, 150_000, 0.85), basis: "default" },
  edit: { low: tokens(120_000, 5_000, 0.65), high: tokens(1_200_000, 40_000, 0.85), basis: "default" },
};

export const DEFAULT_RUN_PROFILE: RunProfile = DEFAULT_RUN_PROFILES.scratch;

/**
 * Agent runs are many requests, each priced on its own, so a run's total
 * prompt never hits long-context rates just by adding up. Treat the run as
 * requests of about this size when estimating.
 */
const TYPICAL_REQUEST_PROMPT = 40_000;

function runCost(spec: Pick<ModelSpec, "price" | "longContext">, usage: UsageTokens): number {
  const requests = Math.max(1, Math.round(whole(usage.inputTokens) / TYPICAL_REQUEST_PROMPT));
  const per = (n: number | undefined) => Math.floor(whole(n) / requests);
  return requests * requestCostMicroUsd(spec, {
    inputTokens: per(usage.inputTokens),
    outputTokens: per(usage.outputTokens),
    cacheReadTokens: per(usage.cacheReadTokens),
    cacheWriteTokens: per(usage.cacheWriteTokens),
  });
}

export function estimateRun(
  spec: Pick<ModelSpec, "price" | "longContext">,
  profile: RunProfile,
  sparksForCost: (micro: number) => number,
): RunEstimate {
  const low = runCost(spec, profile.low);
  const high = Math.max(low, runCost(spec, profile.high));
  return {
    lowMicroUsd: low,
    highMicroUsd: high,
    lowSparks: sparksForCost(low),
    highSparks: sparksForCost(high),
    basis: profile.basis,
  };
}

export function estimateRuns(
  spec: Pick<ModelSpec, "price" | "longContext">,
  profiles: RunProfiles,
  sparksForCost: (micro: number) => number,
): RunEstimates {
  const template = estimateRun(spec, profiles.template, sparksForCost);
  const scratch = estimateRun(spec, profiles.scratch, sparksForCost);
  const firstBuild: RunEstimate = {
    lowMicroUsd: Math.min(template.lowMicroUsd, scratch.lowMicroUsd),
    highMicroUsd: Math.max(template.highMicroUsd, scratch.highMicroUsd),
    lowSparks: Math.min(template.lowSparks, scratch.lowSparks),
    highSparks: Math.max(template.highSparks, scratch.highSparks),
    basis: template.basis === "history" && scratch.basis === "history" ? "history" : "default",
  };
  return { firstBuild, edit: estimateRun(spec, profiles.edit, sparksForCost) };
}

/** "$0.04", "$1.20", "<$0.01". */
export function formatUsd(micro: number): string {
  const dollars = micro / 1_000_000;
  if (micro > 0 && dollars < 0.01) return "<$0.01";
  return `$${dollars.toFixed(dollars >= 100 ? 0 : 2)}`;
}

/** "$0.04 to $0.30" or a single value when both ends round the same. */
export function formatUsdRange(low: number, high: number): string {
  const a = formatUsd(low);
  const b = formatUsd(high);
  return a === b ? a : `${a} to ${b}`;
}
