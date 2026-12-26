import { describe, expect, it } from "vitest";
import { normalizeTheme, THEME_CHOICES } from "@/components/theme/constants";

describe("theme choice", () => {
  it("offers light, dark and system", () => {
    expect(THEME_CHOICES).toEqual(["light", "dark", "system"]);
  });

  it("migrates legacy values", () => {
    expect(normalizeTheme("paper")).toBe("light");
    expect(normalizeTheme("night")).toBe("dark");
  });

  it("keeps current values and falls back to system", () => {
    expect(normalizeTheme("light")).toBe("light");
    expect(normalizeTheme("dark")).toBe("dark");
    expect(normalizeTheme("system")).toBe("system");
    expect(normalizeTheme(null)).toBe("system");
    expect(normalizeTheme("sepia")).toBe("system");
  });
});
