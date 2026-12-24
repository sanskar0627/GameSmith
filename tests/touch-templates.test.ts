import { describe, expect, it } from "vitest";

import { TOUCH_IDEAS, TOUCH_TEMPLATE_NOTE } from "@/lib/games/touch-ideas";
import { briefAdditions, targetInstructions } from "@/lib/server/agent/prompt-targets";
import { getTemplate, selectTemplate, touchTemplates } from "@/lib/server/agent/templates";

describe("touch-ready templates", () => {
  it("marks the runner as touch-ready in the bundle", () => {
    expect(touchTemplates().map((t) => t.id)).toContain("runner");
    expect(getTemplate("runner")?.touch).toBe(true);
  });

  it("each composer touch idea picks a touch-ready template", () => {
    expect(TOUCH_IDEAS.length).toBeGreaterThan(0);
    for (const idea of TOUCH_IDEAS) {
      const template = selectTemplate({ title: idea.label, pitch: idea.prompt, loop: "" }, null);
      expect(template?.id).toBe(idea.template);
      expect(template?.touch).toBe(true);
    }
    expect(TOUCH_TEMPLATE_NOTE).not.toMatch(/\u2014/);
  });
});

describe("brief nudge for phone targets", () => {
  it("names the touch-ready templates and asks Smith to say so in the brief", () => {
    for (const targets of [["android"], ["ios"], ["web", "android", "ios"]] as const) {
      const text = briefAdditions(targets, "portrait");
      expect(text).toContain("TOUCH controls first");
      expect(text).toContain("Touch-ready starting points: Endless lane runner (endless-runner)");
      expect(text).toContain("say in the feel line that it starts from GameSmith's touch-ready endless lane runner");
      expect(text).toContain("portrait phones");
    }
  });

  it("stays silent for web-only games", () => {
    expect(briefAdditions(["web"], "landscape")).toBe("");
    expect(briefAdditions(null, null)).toBe("");
  });

  it("keeps the brief rule without a template list when none is touch-ready", () => {
    const text = briefAdditions(["android"], "landscape", []);
    expect(text).toContain("TOUCH controls first");
    expect(text).not.toContain("Touch-ready starting points");
  });

  it("tells phone games to keep progress with the kit services, not raw localStorage", () => {
    const text = targetInstructions(["android"], "landscape");
    expect(text).toContain("services.save / services.load");
    expect(text).not.toContain("Save progress and best scores with localStorage");
  });
});
