import { describe, expect, it } from "vitest";

import { getModel, MODELS, stepClass } from "@/lib/ai/models";
import { budgetFor, RunTracker } from "@/lib/server/agent/budget";

describe("step budgets per model class", () => {
  it("gives cheap models room for a first scratch build", () => {
    expect(stepClass(getModel("openrouter/deepseek/deepseek-v4.1-flash")!)).toBe("light");
    expect(stepClass(getModel("anthropic/claude-haiku-5-5")!)).toBe("light");
    expect(stepClass(getModel("anthropic/claude-sonnet-5-6")!)).toBe("standard");
    expect(budgetFor("scratch", undefined, "light").maxSteps).toBeGreaterThanOrEqual(75);
    expect(budgetFor("scratch", undefined, "standard").maxSteps).toBe(50);
    for (const spec of MODELS) {
      const budget = budgetFor("scratch", undefined, stepClass(spec));
      expect(budget.hardCap).toBeGreaterThan(budget.maxSteps);
      expect(budget.hardCap).toBeLessThanOrEqual(120);
    }
  });

  it("extends a run in steps until the hard cap, never past it", () => {
    const tracker = new RunTracker("scratch", undefined, 0, "light");
    const start = tracker.budget.maxSteps;
    const first = tracker.extend();
    expect(first).toBeGreaterThan(0);
    expect(tracker.budget.maxSteps).toBe(start + first);
    expect(tracker.budget.wrapUpAt).toBe(Math.floor(tracker.budget.maxSteps * 0.8));
    while (tracker.extend() > 0);
    expect(tracker.budget.maxSteps).toBe(tracker.budget.hardCap);
    expect(tracker.extend()).toBe(0);
    expect(tracker.metrics.maxSteps).toBe(tracker.budget.hardCap);
  });

  it("keeps an explicit step limit as the hard cap unless one is given", () => {
    expect(budgetFor("edit", 10).hardCap).toBe(10);
    expect(budgetFor("edit", 10, "standard", 14).hardCap).toBe(14);
  });
});
