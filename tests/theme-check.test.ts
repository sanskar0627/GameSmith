import { readFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

import { describe, expect, it } from "vitest";

import { parseHex } from "@/lib/server/agent/theme/color";
import { expectedColors, imageSignature, kitSignature, paletteMatch, rankKits, referenceSignature, signatureSimilarity, SIGNATURE_BINS, themeCheck, voidShare } from "@/lib/server/agent/theme/check";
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

const fixture = (name: string) => readFileSync(`tests/fixtures/theme/${name}.png`);
const specFor = (environment: string, template: string) => ({ ...fallbackSpec({ title: "x", pitch: `a ${environment} ${template}` }, template), weather: "none" as const });

describe("kit histograms", () => {
  it("tells snow from city by brightness and hue, which the flat palette match could not", () => {
    const snowSig = kitSignature(snow, "runner");
    const citySig = kitSignature(city, "runner");
    expect(snowSig.length).toBe(SIGNATURE_BINS);
    expect(signatureSimilarity(snowSig, snowSig)).toBeCloseTo(1, 5);
    expect(signatureSimilarity(imageSignature(decodePng(scene(snow))), snowSig)).toBeGreaterThan(signatureSimilarity(imageSignature(decodePng(scene(snow))), citySig));
    expect(signatureSimilarity(imageSignature(decodePng(scene(city))), citySig)).toBeGreaterThan(signatureSimilarity(imageSignature(decodePng(scene(city))), snowSig));
  });

  it.each([
    ["runner-snow", "runner", "snow"],
    ["runner-city", "runner", "city"],
    ["kart-snow", "kart", "snow"],
    ["kart-city", "kart", "city"],
    ["platformer-underwater", "platformer", "underwater"],
    ["kart-lava", "kart", "lava"],
  ])("ranks the right kit first on a real %s frame", (name, template, environment) => {
    const ranked = rankKits(decodePng(new Uint8Array(fixture(name))), specFor(environment, template), template);
    expect(ranked[0]!.environment).toBe(environment);
    expect(ranked[0]!.score - ranked[1]!.score).toBeGreaterThan(0.05);
  });

  it("flags a snowy frame checked against a city theme, and passes it against its own", () => {
    const frame = fixture("runner-snow");
    const wrong = themeCheck({ spec: specFor("city", "runner"), screenshot: frame, telemetry: null, templateId: "runner" });
    expect(wrong.issues.join("\n")).toMatch(/don't read as a day city world .* looks more like a snow world/);
    expect(wrong.metrics.kitRank).toBe(2);
    const right = themeCheck({ spec: specFor("snow", "runner"), screenshot: frame, telemetry: null, templateId: "runner" });
    expect(right.metrics.kitRank).toBe(1);
    expect(right.issues.filter((i) => /don't read as/.test(i))).toEqual([]);
    const reef = themeCheck({ spec: specFor("desert", "platformer"), screenshot: fixture("platformer-underwater"), telemetry: null, templateId: "platformer" });
    expect(reef.metrics.closest).toBe("underwater");
    expect(reef.issues.some((i) => /looks more like a underwater world/.test(i))).toBe(true);
  });

  it("has measured references per template, kit and time, with sensible fallbacks", () => {
    expect(referenceSignature("runner", "snow", "day")).toHaveLength(SIGNATURE_BINS);
    expect(referenceSignature("kart", "lava", "day")).toEqual(referenceSignature("kart", "lava", "dusk"));
    expect(referenceSignature("platformer", "underwater", "night")).toEqual(referenceSignature("platformer", "underwater", "day"));
    expect(referenceSignature("runner", "meadow", "dawn")).toEqual(referenceSignature("runner", "meadow", "dusk"));
    expect(referenceSignature("puzzle", "snow", "day")).toBeNull();
    expect(referenceSignature("runner", "snow", "day", { bins: 7, refs: {} })).toBeNull();
    for (const template of ["runner", "kart", "platformer"]) for (const environment of ["meadow", "city", "snow", "desert", "lava", "jungle", "neon", "space", "underwater", "autumn", "haunted"] as const) {
      expect(referenceSignature(template, environment, "day"), `${template} ${environment}`).not.toBeNull();
    }
  });
});

