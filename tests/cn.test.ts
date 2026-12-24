import { describe, expect, it } from "vitest";

import { cn } from "@/lib/utils";

describe("cn", () => {
  it("keeps the display type scale next to a text colour", () => {
    expect(cn("font-heading text-display-sm font-normal text-foreground")).toBe("font-heading text-display-sm font-normal text-foreground");
    expect(cn("text-micro text-ember-text")).toBe("text-micro text-ember-text");
  });

  it("still lets a later size win over an earlier one", () => {
    expect(cn("text-display-sm", "text-display-md")).toBe("text-display-md");
    expect(cn("text-sm", "text-display-lg")).toBe("text-display-lg");
  });
});
