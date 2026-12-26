import type { ModelSpec, RunEstimate, RunEstimates, TokenPrices } from "./models";

export type UsageTokens = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
};

const whole = (n: number | undefined) => (typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);

export function pricesFor(spec: Pick<ModelSpec, "price" | "longContext">, promptTokens: number): TokenPrices {
  return spec.longContext && promptTokens > spec.longContext.above ? spec.longContext : spec.price;
}

export function exactCostMicroUsd(spec: Pick<ModelSpec, "price" | "longContext">, usage: UsageTokens): number {
  const input = whole(usage.inputTokens);
  const output = whole(usage.outputTokens);
  const cacheRead = Math.min(whole(usage.cacheReadTokens), input);
  const cacheWrite = Math.min(whole(usage.cacheWriteTokens), input - cacheRead);
  const plain = input - cacheRead - cacheWrite;
  const p = pricesFor(spec, input);
  const total =
    plain * p.input +
    cacheRead * (p.cacheRead ?? p.input) +
    cacheWrite * (p.cacheWrite ?? p.input) +
    output * p.output;
  return total / 1_000_000;
}

export function requestCostMicroUsd(spec: Pick<ModelSpec, "price" | "longContext">, usage: UsageTokens): number {
  return Math.ceil(exactCostMicroUsd(spec, usage));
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

export function formatUsd(micro: number): string {
  const dollars = micro / 1_000_000;
  if (micro > 0 && dollars < 0.01) return "<$0.01";
  return `$${dollars.toFixed(dollars >= 100 ? 0 : 2)}`;
}

export function formatUsdRange(low: number, high: number): string {
  const a = formatUsd(low);
  const b = formatUsd(high);
  return a === b ? a : `${a} to ${b}`;
}
