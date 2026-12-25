import { describe, expect, it } from "vitest";

import { nextRadioIndex, radioTabIndex } from "@/lib/radio-keys";

describe("radio group keys", () => {
  it("moves with arrows and wraps around", () => {
    expect(nextRadioIndex("ArrowRight", 0, 3)).toBe(1);
    expect(nextRadioIndex("ArrowDown", 2, 3)).toBe(0);
    expect(nextRadioIndex("ArrowLeft", 0, 3)).toBe(2);
    expect(nextRadioIndex("ArrowUp", 1, 3)).toBe(0);
    expect(nextRadioIndex("Home", 2, 3)).toBe(0);
    expect(nextRadioIndex("End", 0, 3)).toBe(2);
  });

  it("ignores other keys and focus outside the group", () => {
    expect(nextRadioIndex("Enter", 0, 3)).toBeNull();
    expect(nextRadioIndex("Tab", 1, 3)).toBeNull();
    expect(nextRadioIndex("ArrowRight", -1, 3)).toBeNull();
    expect(nextRadioIndex("ArrowRight", 0, 0)).toBeNull();
  });

  it("gives the group exactly one tab stop", () => {
    expect([true, false, false].map((s, i) => radioTabIndex(s, i, true))).toEqual([0, -1, -1]);
    expect([false, false, true].map((s, i) => radioTabIndex(s, i, true))).toEqual([-1, -1, 0]);
    expect([false, false, false].map((s, i) => radioTabIndex(s, i, false))).toEqual([0, -1, -1]);
  });
});
