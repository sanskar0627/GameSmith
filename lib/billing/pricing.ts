import { requestCostMicroUsd, type UsageTokens } from "@/lib/ai/cost";
import type { ModelSpec } from "@/lib/ai/models";

import type { Pack, Plan, PlanId } from "./types";

export const SPARK_COST_MICRO_USD = 500;

export const PLANS: Plan[] = [
  {
    id: "free",
    name: "Spark",
    priceMonthly: 0,
    sparks: 2_000,
    perks: ["2,000 sparks every month", "Share links", "Bring your own API keys"],
  },
  {
    id: "forge",
    name: "Forge",
    priceMonthly: 20,
    sparks: 20_000,
    perks: ["20,000 sparks every month", "Everything in Spark", "Top up with sparks packs"],
  },
  {
    id: "studio",
    name: "Studio",
    priceMonthly: 60,
    sparks: 80_000,
    perks: ["80,000 sparks every month", "Everything in Forge", "Best value per spark"],
  },
];

export const PACKS: Pack[] = [
  { id: "pack_5k", name: "5,000 sparks", sparks: 5_000, price: 5 },
  { id: "pack_25k", name: "25,000 sparks", sparks: 25_000, price: 20 },
];

export function getPlan(id: PlanId): Plan {
  return PLANS.find((p) => p.id === id) ?? PLANS[0];
}

export function planAllowance(id: PlanId): number {
  return getPlan(id).sparks;
}

export type TokenUsage = UsageTokens & {
  reasoningTokens?: number;
  costMicroUsd?: number;
  reportedCostMicroUsd?: number;
};

export function costMicroUsd(spec: ModelSpec, usage: TokenUsage): number {
  if (usage.costMicroUsd !== undefined) return Number.isFinite(usage.costMicroUsd) ? Math.max(0, Math.ceil(usage.costMicroUsd)) : 0;
  return requestCostMicroUsd(spec, usage);
}

export function sparksForCost(costMicro: number): number {
  return !(costMicro > 0) || !Number.isFinite(costMicro) ? 0 : Math.ceil(costMicro / SPARK_COST_MICRO_USD);
}

export const RUN_BUDGET_TOKENS: TokenUsage = { inputTokens: 400_000, outputTokens: 40_000 };

export function runBudgetSparks(spec: ModelSpec): number {
  return sparksForCost(costMicroUsd(spec, RUN_BUDGET_TOKENS));
}

export const MIN_RUN_SPARKS = 20;
