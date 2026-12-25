import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { EnumField, SEGMENTED_ENUM_LIMIT, tunableName } from "@/components/workspace/tweaks/tweak-panel";

const noop = () => {};

describe("tweak panel enum field", () => {
  it("shows a labelled select for long lists like weather and ground", () => {
    const options = ["none", "snow", "rain", "embers", "ash", "leaves", "petals", "sparks", "bubbles", "dust", "fireflies"];
    const html = renderToStaticMarkup(<EnumField label="Kind" options={options} value="rain" onChange={noop} />);
    expect(html).toContain("<select");
    expect(html).toContain('aria-label="Kind"');
    expect(html).not.toContain('role="radio"');
    for (const option of options) expect(html).toContain(`<option data-slot="native-select-option" class="bg-[Canvas] text-[CanvasText]" value="${option}"`);
    expect(html).toMatch(/value="rain" selected=""/);
  });

  it("keeps the segmented control for short lists with one tab stop", () => {
    const html = renderToStaticMarkup(<EnumField label="Mode" options={["physical", "gradient"]} value="gradient" onChange={noop} />);
    expect(SEGMENTED_ENUM_LIMIT).toBeGreaterThanOrEqual(2);
    expect(html).toContain('role="radiogroup"');
    expect(html).not.toContain("<select");
    expect(html.match(/tabindex="0"/g)).toHaveLength(1);
    expect(html).toMatch(/aria-checked="true" tabindex="0"[^>]*>gradient</);
  });
});

describe("tweak setting names", () => {
  it("adds the group so repeated labels stay distinct for screen readers", () => {
    expect(tunableName({ group: "Ground", label: "Pattern" })).toBe("Ground pattern");
    expect(tunableName({ group: "Runoff", label: "Pattern" })).toBe("Runoff pattern");
    expect(tunableName({ group: "Light", label: "Hemi ground" })).toBe("Light hemi ground");
    expect(tunableName({ group: "Sky", label: "Sky top" })).toBe("Sky top");
    expect(tunableName({ group: "", label: "Laps" })).toBe("Laps");
  });
});
