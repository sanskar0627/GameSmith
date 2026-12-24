import { describe, expect, it } from "vitest";

import { COLLECT_SCRIPT, evaluateMobilePlaytest, PROBE_SCRIPT, type MobileObservation } from "@/lib/server/agent/playtest-mobile";
import { briefAdditions, targetInstructions } from "@/lib/server/agent/prompt-targets";

const good: MobileObservation = {
  viewport: { width: 360, height: 640 },
  errors: [],
  listeners: ["pointerdown", "pointermove", "pointerup", "visibilitychange", "resize", "keydown"],
  viewportMeta: "width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover",
  usesSafeArea: true,
  fps: 58,
  scrollWidth: 360,
  scrollHeight: 640,
  canvasCoverage: 1,
  respondedToTap: true,
  pausesWhenHidden: true,
  minFontPx: 16,
  smallTargets: [],
  visibleText: "SKY RUNNER Tap to play",
  sourceText: 'pauseButton(togglePause); el.textContent = "Play again";',
  audioContexts: 1,
};

const check = (o: MobileObservation, id: string) => evaluateMobilePlaytest(o).checks.find((c) => c.id === id)!;

describe("mobile playtest evaluation", () => {
  it("passes a touch-ready game with every check green", () => {
    const result = evaluateMobilePlaytest(good, 4, new Date("2026-12-24T00:00:00Z"));
    expect(result.ok).toBe(true);
    expect(result.gameVersion).toBe(4);
    expect(result.checks.every((c) => c.ok)).toBe(true);
  });

  it("fails on console errors, keyboard-only input, no reaction to taps, scrolling pages and running in the background", () => {
    const result = evaluateMobilePlaytest({
      ...good,
      errors: ["TypeError: x is undefined"],
      listeners: ["keydown", "keyup"],
      respondedToTap: false,
      scrollWidth: 800,
      pausesWhenHidden: false,
    });
    expect(result.ok).toBe(false);
    const failed = result.checks.filter((c) => !c.ok && c.blocking).map((c) => c.id);
    expect(failed).toEqual(["console-errors", "touch-input", "responds-to-tap", "fits-screen", "pause-hidden"]);
    expect(check({ ...good, errors: ["boom"] }, "console-errors").detail).toContain("boom");
  });

  it("only advises on hover-only input, zoom, safe areas, small text and small buttons", () => {
    const o: MobileObservation = {
      ...good,
      listeners: ["mouseover", "mousemove", "click", "visibilitychange"],
      viewportMeta: "width=device-width, initial-scale=1.0",
      usesSafeArea: false,
      minFontPx: 9,
      smallTargets: ["Pause (24x24)"],
      fps: 12,
    };
    const result = evaluateMobilePlaytest(o);
    expect(result.ok).toBe(true);
    const advice = result.checks.filter((c) => !c.ok).map((c) => c.id);
    expect(advice).toEqual(["no-hover-only", "no-zoom", "safe-area", "frame-rate", "readable-text", "touch-targets"]);
    expect(result.checks.filter((c) => !c.ok).every((c) => !c.blocking)).toBe(true);
  });

  it("looks for start, pause and restart in visible text and the game's scripts", () => {
    const bare = { ...good, visibleText: "", sourceText: "" };
    expect(check(bare, "start-screen").ok).toBe(false);
    expect(check(bare, "pause").ok).toBe(false);
    expect(check(bare, "restart").ok).toBe(false);
    expect(check({ ...bare, visibleText: "Touch to start" }, "start-screen").ok).toBe(true);
    expect(check({ ...bare, sourceText: "retry" }, "restart").ok).toBe(true);
  });

  it("ships probe scripts that parse as JavaScript", () => {
    expect(() => new Function(PROBE_SCRIPT)).not.toThrow();
    expect(() => new Function(`return ${COLLECT_SCRIPT}`)).not.toThrow();
  });
});

describe("target-specific prompt", () => {
  it("keeps web-only games to a short pointer-events note", () => {
    const text = targetInstructions(["web"], "landscape");
    expect(text).toContain("Web browsers");
    expect(text).not.toContain("setupMobile");
    expect(briefAdditions(["web"], "landscape")).toBe("");
  });

  it("gives mobile games the kit, orientation, safe areas, performance budget and game flow rules", () => {
    const text = targetInstructions(["web", "android"], "portrait");
    expect(text).toContain("Google Play (Android)");
    expect(text).not.toContain("App Store");
    expect(text).toContain('setupMobile({ orientation: "portrait"');
    expect(text).toContain("PORTRAIT");
    for (const needle of ["VirtualJoystick", "TouchButton", "onSwipe", "safePadding()", "hudFontSize()", "pauseButton", "Tap to play", "draw calls", "services.save", "keyboard and mouse must keep working"]) {
      expect(text).toContain(needle);
    }
  });

  it("names both stores for Android plus iOS and adapts to either orientation", () => {
    const text = targetInstructions(["android", "ios"], "both");
    expect(text).toContain("Google Play (Android) and the App Store (iPhone and iPad)");
    expect(text).toContain("BOTH orientations");
    expect(text).not.toContain("keyboard and mouse must keep working");
    expect(briefAdditions(["ios"], "both")).toContain("TOUCH controls first");
  });

  it("normalizes junk targets to web", () => {
    expect(targetInstructions(null, null)).toContain("Web browsers");
    expect(targetInstructions(["web", "web"], "landscape")).toContain("Web browsers");
  });
});
