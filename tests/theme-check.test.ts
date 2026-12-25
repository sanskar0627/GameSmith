import { deflateSync } from "node:zlib";

import { describe, expect, it } from "vitest";

import { parseHex } from "@/lib/server/agent/theme/color";
import { expectedColors, paletteMatch, themeCheck, voidShare } from "@/lib/server/agent/theme/check";
import { fallbackSpec } from "@/lib/server/agent/theme/fallback";
import { resolveLook } from "@/lib/server/agent/theme/render";
import type { ThemeSpec } from "@/lib/server/agent/theme/spec";
import { decodePng } from "@/lib/server/agent/playtest/png";

const CRC = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return (buf: Buffer) => {
    let c = 0xffffffff;
    for (const b of buf) c = table[(c ^ b) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
})();

function chunk(type: string, data: Buffer) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(CRC(body));
  return Buffer.concat([len, body, crc]);
}

function png(width: number, height: number, paint: (x: number, y: number) => string): Buffer {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    for (let x = 0; x < width; x++) {
      const [r, g, b] = parseHex(paint(x, y));
      const o = y * (width * 4 + 1) + 1 + x * 4;
      raw[o] = r;
      raw[o + 1] = g;
      raw[o + 2] = b;
      raw[o + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

function scene(spec: ThemeSpec, overrideGround?: string) {
  const look = resolveLook(spec);
  return png(160, 100, (x, y) => {
    if (y < 40) return y < 20 ? look.sky.top : look.sky.horizon;
    if (y < 50) return look.fog.color;
    if (x > 60 && x < 100) return look.bed.color;
    return overrideGround ?? look.ground.color;
  });
}

const lava = fallbackSpec({ title: "Lava Circuit", pitch: "kart racing on a volcano" }, "kart");
const snow = fallbackSpec({ title: "Frostfall Dash", pitch: "a fox runner in the snow at dusk" }, "runner");
const city = fallbackSpec({ title: "Rail Rush", pitch: "subway runner" }, "runner");
const liveSnow = { data: { weather: "snow", weatherCount: 900 } };

describe("theme check", () => {
  it("passes a frame painted from the theme with its weather running", () => {
    const result = themeCheck({ spec: snow, screenshot: scene(snow), telemetry: liveSnow, templateId: "runner" });
    expect(result.issues).toEqual([]);
    expect(result.state).toBe("pass");
    expect(result.metrics.paletteMatch).toBeGreaterThan(0.9);
  });

  it("flags a re-skin that kept the template's city look instead of the snowy dusk", () => {
    const result = themeCheck({ spec: snow, screenshot: scene(city), telemetry: { data: { weather: "none", weatherCount: 0 } }, templateId: "runner" });
    expect(result.state).toBe("warn");
    expect(result.issues.join("\n")).toMatch(/snow weather from the theme isn't on screen/);
    expect(result.issues.join("\n")).toMatch(/sky doesn't show the theme's dusk snow look/);
    expect(result.metrics.skyMatch).toBeLessThan(0.2);
  });

  it("flags a palette that reads as a different world", () => {
    const neon = fallbackSpec({ title: "Neon Drift", pitch: "neon city kart at night" }, "kart");
    const result = themeCheck({ spec: neon, screenshot: scene(fallbackSpec({ title: "Dune", pitch: "desert kart" }, "kart")), telemetry: null, templateId: "kart" });
    expect(result.issues.join("\n")).toMatch(/don't read as a night neon world/);
    expect(result.metrics.closest).toBeTruthy();
  });

  it("flags a big flat black void where the ground should be", () => {
    const frame = scene(lava, "#000000");
    const result = themeCheck({ spec: lava, screenshot: frame, telemetry: { data: { weather: "embers", weatherCount: 400 } } });
    expect(result.metrics.voidShare).toBeGreaterThan(0.3);
    expect(result.issues.some((i) => /flat black/.test(i))).toBe(true);
    expect(voidShare(decodePng(scene(lava)), expectedColors(lava))).toBeLessThan(0.05);
  });

  it("does not call a dark sky a void, and skips what it cannot measure", () => {
    const space = fallbackSpec({ title: "Star Run", pitch: "a space runner" }, "runner");
    const look = resolveLook(space);
    const frame = png(160, 100, (x, y) => (y < 60 ? look.sky.top : look.ground.color));
    expect(voidShare(decodePng(frame), expectedColors(space))).toBe(0);
    expect(themeCheck({ spec: space, screenshot: null, telemetry: null }).state).toBe("skip");
    expect(themeCheck({ spec: { ...space, weather: "none" }, screenshot: null, telemetry: { data: {} } }).state).toBe("pass");
  });

  it("scores palette distance on real pixels", () => {
    const img = decodePng(scene(lava));
    expect(paletteMatch(img, expectedColors(lava))).toBeGreaterThan(0.9);
    expect(paletteMatch(img, ["#00ff00"])).toBeLessThan(0.05);
  });
});
