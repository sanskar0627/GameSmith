import { describe, expect, it } from "vitest";

import { DEFAULT_RUN_PROFILES, estimateRuns } from "@/lib/ai/cost";
import { cheaperFit, DEFAULT_MODEL_ID, exceedsBalance, MODELS, pickInitialModel, type ModelAccess, type ModelOption } from "@/lib/ai/models";
import { planAllowance, sparksForCost } from "@/lib/billing/pricing";
import { decideAccess } from "@/lib/server/ai/access";

function optionsFor(access: (spec: (typeof MODELS)[number]) => ModelAccess): ModelOption[] {
  return MODELS.map((spec) => ({
    id: spec.id,
    provider: spec.provider,
    label: spec.label,
    blurb: spec.blurb,
    access: access(spec),
    estimate: estimateRuns(spec, DEFAULT_RUN_PROFILES, sparksForCost),
  }));
}

const STARTER_SPARKS = planAllowance("free");

describe("models for a low spark balance", () => {
  const sparks = optionsFor((spec) => decideAccess(spec, undefined, true));
  const sonnet = sparks.find((o) => o.id === DEFAULT_MODEL_ID)!;

  it("knows the default's first build can cost more than the starter sparks", () => {
    expect(sonnet.estimate.firstBuild.highSparks).toBeGreaterThan(STARTER_SPARKS);
    expect(exceedsBalance(sonnet, STARTER_SPARKS)).toBe(true);
    expect(exceedsBalance(sonnet, 50_000)).toBe(false);
    expect(exceedsBalance(sonnet, null)).toBe(false);
  });

  it("starts a starter wallet on Claude Haiku, whose whole first-build range fits", () => {
    const picked = pickInitialModel(sparks, null, STARTER_SPARKS);
    expect(picked).toBe("anthropic/claude-haiku-5-5");
    expect(sparks.find((o) => o.id === picked)!.estimate.firstBuild.highSparks).toBeLessThanOrEqual(STARTER_SPARKS);
  });

  it("keeps the default for a big balance and keeps a game's own model", () => {
    expect(pickInitialModel(sparks, null, 50_000)).toBe(DEFAULT_MODEL_ID);
    expect(pickInitialModel(sparks, null)).toBe(DEFAULT_MODEL_ID);
    expect(pickInitialModel(sparks, "openai/gpt-6.2-sol", STARTER_SPARKS)).toBe("openai/gpt-6.2-sol");
  });

  it("keeps the default when the user's own key pays for it", () => {
    const byok = optionsFor((spec) => (spec.provider === "anthropic" ? { kind: "byok" } : decideAccess(spec, undefined, true)));
    expect(pickInitialModel(byok, null, 10)).toBe(DEFAULT_MODEL_ID);
  });

  it("falls back to the next cheap model when Anthropic isn't on sparks", () => {
    const noAnthropic = optionsFor((spec) => decideAccess(spec, undefined, spec.provider !== "anthropic"));
    expect(pickInitialModel(noAnthropic, null, STARTER_SPARKS)).toBe("openrouter/deepseek/deepseek-v4.1-flash");
  });

  it("still picks a cheap model when even its high end is above a tiny balance", () => {
    expect(cheaperFit(sparks, 100)).toBeNull();
    expect(pickInitialModel(sparks, null, 100)).toBe("anthropic/claude-haiku-5-5");
  });

  it("suggests a cheaper model per estimate kind", () => {
    expect(cheaperFit(sparks, STARTER_SPARKS)?.id).toBe("anthropic/claude-haiku-5-5");
    expect(exceedsBalance(sonnet, 5_000, "edit")).toBe(false);
  });
});
