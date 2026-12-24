import { describe, expect, it } from "vitest";

import { DEFAULT_RUN_PROFILES, estimateRuns } from "@/lib/ai/cost";
import { MODELS, type ModelAccess, type ModelOption } from "@/lib/ai/models";
import { lockedHint, pickerSections } from "@/lib/ai/picker";
import { sparksForCost } from "@/lib/billing/pricing";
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

const flat = (groups: { models: ModelOption[] }[]) => groups.flatMap((g) => g.models.map((m) => m.id));

describe("model picker order", () => {
  it("puts credit models first and BYOK-only models after for a user with no keys", () => {
    const options = optionsFor((spec) => decideAccess(spec, undefined, true));
    const { usable, locked } = pickerSections(options);
    const usableIds = flat(usable);
    const lockedIds = flat(locked);
    expect(usableIds.length).toBeGreaterThan(0);
    expect(lockedIds.length).toBeGreaterThan(0);
    for (const id of usableIds) expect(options.find((o) => o.id === id)!.access.kind).toBe("credits");
    for (const id of lockedIds) expect(options.find((o) => o.id === id)!.access.kind).toBe("locked");
    expect(new Set([...usableIds, ...lockedIds]).size).toBe(options.length);
    expect(MODELS.filter((m) => m.credits).map((m) => m.id).sort()).toEqual([...usableIds].sort());
  });

  it("keeps the provider order inside each section", () => {
    const options = optionsFor((spec) => decideAccess(spec, undefined, true));
    const order = ["anthropic", "openai", "openrouter", "custom"];
    for (const section of Object.values(pickerSections(options))) {
      const keys = section.map((g) => g.key);
      expect(keys).toEqual([...keys].sort((a, b) => order.indexOf(a) - order.indexOf(b)));
    }
  });

  it("shows everything as locked with an add-key hint when no platform key and no user key exist", () => {
    const options = optionsFor((spec) => decideAccess(spec, undefined, false));
    const { usable, locked } = pickerSections(options);
    expect(usable).toEqual([]);
    expect(flat(locked)).toHaveLength(options.length);
    const claude = options.find((o) => o.provider === "anthropic")!;
    expect(lockedHint(claude)).toBe("Add your Anthropic key to use it");
  });

  it("has no locked section once every provider has a key", () => {
    const options = optionsFor(() => ({ kind: "byok" }));
    const { usable, locked } = pickerSections(options);
    expect(locked).toEqual([]);
    expect(flat(usable)).toHaveLength(options.length);
    expect(lockedHint(options[0]!)).toBe("");
  });

  it("lists custom OpenRouter models under their own heading", () => {
    const options: ModelOption[] = [
      ...optionsFor(() => ({ kind: "locked", reason: "needs-key" })),
      { ...optionsFor(() => ({ kind: "byok" }))[0]!, id: "openrouter/custom/x", provider: "openrouter", custom: true, label: "Custom X" },
    ];
    const { usable, locked } = pickerSections(options);
    expect(usable).toEqual([expect.objectContaining({ key: "custom", label: "Your OpenRouter models" })]);
    expect(locked.some((g) => g.key === "custom")).toBe(false);
  });
});
