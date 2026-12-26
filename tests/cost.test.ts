import { describe, expect, it } from "vitest";

import { DEFAULT_RUN_PROFILE, DEFAULT_RUN_PROFILES, estimateRun, estimateRuns, exactCostMicroUsd, formatUsd, formatUsdRange, requestCostMicroUsd } from "@/lib/ai/cost";
import { getModel, MODELS } from "@/lib/ai/models";
import { accumulateUsage } from "@/lib/ai/usage";
import { usageFromError } from "@/lib/server/agent/usage";
import { costMicroUsd, sparksForCost, type TokenUsage } from "@/lib/billing/pricing";

const sonnet = getModel("anthropic/claude-sonnet-5-6")!;
const haiku = getModel("anthropic/claude-haiku-5-5")!;
const sol = getModel("openai/gpt-6.2-sol")!;

describe("requestCostMicroUsd", () => {
  it("prices plain input and output from the catalog ($2 / $10 per MTok)", () => {
    expect(requestCostMicroUsd(sonnet, { inputTokens: 1_000_000, outputTokens: 0 })).toBe(2_000_000);
    expect(requestCostMicroUsd(sonnet, { inputTokens: 0, outputTokens: 1_000_000 })).toBe(10_000_000);
    expect(requestCostMicroUsd(sonnet, { inputTokens: 1_000, outputTokens: 100 })).toBe(3_000);
  });

  it("bills cache reads and writes at their own rates, as part of the prompt", () => {
    const cost = requestCostMicroUsd(sonnet, {
      inputTokens: 1_000_000,
      outputTokens: 0,
      cacheReadTokens: 600_000,
      cacheWriteTokens: 100_000,
    });
    expect(cost).toBe(60_000 + 250_000 + 600_000);
  });

  it("treats cache writes as plain input where the provider doesn't charge for them (OpenAI)", () => {
    expect(requestCostMicroUsd(sol, { inputTokens: 100_000, outputTokens: 0, cacheWriteTokens: 50_000 })).toBe(200_000);
  });

  it("caps cache counts at the prompt size and never goes negative", () => {
    const cost = requestCostMicroUsd(sonnet, { inputTokens: 1_000, outputTokens: -5, cacheReadTokens: 5_000 });
    expect(cost).toBe(100);
  });

  it("switches the whole request to long-context rates above the threshold", () => {
    const under = requestCostMicroUsd(haiku, { inputTokens: 100_000, outputTokens: 1_000 });
    const over = requestCostMicroUsd(haiku, { inputTokens: 100_001, outputTokens: 1_000 });
    expect(under).toBe(10_000 + 500);
    expect(over).toBe(Math.ceil((100_001 * 500_000 + 1_000 * 2_500_000) / 1_000_000));
  });
});

describe("accumulateUsage", () => {
  it("prices each step on its own, so a long run of short requests stays at short rates", () => {
    const total: TokenUsage = { inputTokens: 0, outputTokens: 0 };
    for (let i = 0; i < 5; i++) {
      accumulateUsage(total, { usage: { inputTokens: 60_000, outputTokens: 2_000, inputTokenDetails: { cacheReadTokens: 40_000 } } }, haiku);
    }
    expect(total.inputTokens).toBe(300_000);
    expect(total.cacheReadTokens).toBe(200_000);
    expect(total.costMicroUsd).toBe(5 * (2_000 + 400 + 1_000));
    expect(costMicroUsd(haiku, { ...total, costMicroUsd: undefined })).toBeGreaterThan(total.costMicroUsd!);
    expect(costMicroUsd(haiku, total)).toBe(total.costMicroUsd);
  });

  it("adds reasoning tokens and OpenRouter's reported cost", () => {
    const total: TokenUsage = { inputTokens: 0, outputTokens: 0 };
    accumulateUsage(
      total,
      {
        usage: { inputTokens: 10, outputTokens: 20, outputTokenDetails: { reasoningTokens: 7 } },
        providerMetadata: { openrouter: { usage: { cost: 0.0123 } } },
      },
      sonnet,
    );
    accumulateUsage(total, { usage: { inputTokens: 5, outputTokens: 5 } }, sonnet);
    expect(total.reasoningTokens).toBe(7);
    expect(total.reportedCostMicroUsd).toBe(12_300);
  });

  it("ignores missing or junk numbers", () => {
    const total: TokenUsage = { inputTokens: 0, outputTokens: 0 };
    accumulateUsage(total, { usage: { inputTokens: Number.NaN, outputTokens: undefined } }, sonnet);
    accumulateUsage(total, {}, sonnet);
    expect(total).toMatchObject({ inputTokens: 0, outputTokens: 0, costMicroUsd: 0 });
  });
});

describe("estimateRun", () => {
  it("gives an ordered, positive range for every catalog model", () => {
    for (const spec of MODELS) {
      const e = estimateRun(spec, DEFAULT_RUN_PROFILE, sparksForCost);
      expect(e.lowMicroUsd).toBeGreaterThan(0);
      expect(e.highMicroUsd).toBeGreaterThanOrEqual(e.lowMicroUsd);
      expect(e.highSparks).toBeGreaterThanOrEqual(e.lowSparks);
      expect(e.basis).toBe("default");
    }
  });

  it("ranks models by price", () => {
    const cheap = estimateRun(haiku, DEFAULT_RUN_PROFILE, sparksForCost);
    const mid = estimateRun(sonnet, DEFAULT_RUN_PROFILE, sparksForCost);
    const top = estimateRun(getModel("anthropic/claude-fable-5-2")!, DEFAULT_RUN_PROFILE, sparksForCost);
    expect(cheap.highMicroUsd).toBeLessThan(mid.highMicroUsd);
    expect(mid.highMicroUsd).toBeLessThan(top.highMicroUsd);
  });

  it("matches measured first builds on a cheap model and keeps edits cheaper", () => {
    const deepseek = getModel("openrouter/deepseek/deepseek-v4.1-flash")!;
    const e = estimateRuns(deepseek, DEFAULT_RUN_PROFILES, sparksForCost);
    const measuredScratch = requestCostMicroUsd(deepseek, { inputTokens: 2_840_000, outputTokens: 117_000, cacheReadTokens: 2_560_000 });
    const measuredTemplate = requestCostMicroUsd(deepseek, { inputTokens: 196_000, outputTokens: 18_000, cacheReadTokens: 134_000 });
    expect(e.firstBuild.lowSparks).toBeLessThanOrEqual(sparksForCost(measuredTemplate));
    expect(e.firstBuild.highSparks).toBeGreaterThanOrEqual(sparksForCost(measuredScratch));
    expect(e.edit.highSparks).toBeLessThan(e.firstBuild.highSparks);
    expect(e.edit.lowSparks).toBeLessThanOrEqual(e.firstBuild.lowSparks);
  });

  it("formats dollars for people", () => {
    expect(formatUsd(0)).toBe("$0.00");
    expect(formatUsd(4_000)).toBe("<$0.01");
    expect(formatUsd(1_234_567)).toBe("$1.23");
    expect(formatUsd(250_000_000)).toBe("$250");
    expect(formatUsdRange(20_000, 300_000)).toBe("$0.02 to $0.30");
    expect(formatUsdRange(1_000, 2_000)).toBe("<$0.01");
  });
});

describe("rounding", () => {
  it("rounds a run's cost once at the end, not on every step", () => {
    const step = { usage: { inputTokens: 1, outputTokens: 0 } };
    expect(exactCostMicroUsd(haiku, step.usage)).toBeCloseTo(0.1);
    expect(requestCostMicroUsd(haiku, step.usage)).toBe(1);
    const total: TokenUsage = { inputTokens: 0, outputTokens: 0 };
    for (let i = 0; i < 100; i++) accumulateUsage(total, step, haiku);
    expect(total.inputTokens).toBe(100);
    expect(costMicroUsd(haiku, total)).toBe(10);
    expect(sparksForCost(costMicroUsd(haiku, total))).toBe(1);
  });

  it("keeps whole-number costs exact", () => {
    expect(exactCostMicroUsd(sonnet, { inputTokens: 1_000, outputTokens: 100 })).toBe(3_000);
    expect(requestCostMicroUsd(sonnet, { inputTokens: 1_000, outputTokens: 100 })).toBe(3_000);
  });
});

describe("usageFromError", () => {
  it("recovers usage a failed structured call still paid for", () => {
    const error = Object.assign(new Error("No object generated"), { usage: { inputTokens: 900, outputTokens: 120 } });
    expect(usageFromError(error)).toEqual({ inputTokens: 900, outputTokens: 120 });
    expect(usageFromError(new Error("network"))).toBeNull();
    expect(usageFromError(null)).toBeNull();
  });
});
