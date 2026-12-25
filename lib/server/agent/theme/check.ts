import { clipWords } from "@/lib/text";

import { decodePng, type Image } from "../playtest/png";
import { colorDistance, mix, parseHex, toHex, type Rgb } from "./color";
import { resolveLook } from "./render";
import { ENVIRONMENTS, type ThemeSpec } from "./spec";

export type ThemeTelemetry = { data?: Record<string, unknown> } | null | undefined;

export type ThemeCheck = {
  state: "pass" | "warn" | "skip";
  issues: string[];
  metrics: { paletteMatch: number | null; skyMatch: number | null; closest: string | null; closestMatch: number | null; voidShare: number | null; weather: string | null; weatherCount: number | null; dominant: string[] };
};

export const PALETTE_MATCH_MIN = 0.35;
export const VOID_SHARE_MAX = 0.12;
const MATCH_DISTANCE = 70;
const SKY_DISTANCE = 90;
export const PALETTE_GAP_MAX = 0.3;
export const SKY_MATCH_MIN = 0.2;
const SKY_TEMPLATES = new Set(["runner", "kart"]);

export function expectedColors(spec: Pick<ThemeSpec, "environment" | "time" | "palette">): string[] {
  const look = resolveLook(spec);
  return [
    look.sky.top,
    look.sky.horizon,
    look.sky.bottom,
    look.fog.color,
    look.ground.color,
    look.ground.detail,
    look.alt.color,
    look.alt.detail,
    look.bed.color,
    look.road.asphalt,
    look.platform.top,
    look.platform.side,
    look.water.color,
    ...(look.ground.glow ? [look.ground.glow] : []),
  ];
}

function pixel(img: Image, x: number, y: number): Rgb {
  const o = (y * img.width + x) * 4;
  return [img.data[o]!, img.data[o + 1]!, img.data[o + 2]!];
}

export function dominantColors(img: Image, count = 5, step = 4): string[] {
  const bins = new Map<number, { n: number; r: number; g: number; b: number }>();
  for (let y = 0; y < img.height; y += step) {
    for (let x = 0; x < img.width; x += step) {
      const [r, g, b] = pixel(img, x, y);
      const key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
      const bin = bins.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
      bin.n++;
      bin.r += r;
      bin.g += g;
      bin.b += b;
      bins.set(key, bin);
    }
  }
  return [...bins.values()]
    .sort((a, b) => b.n - a.n)
    .slice(0, count)
    .map((bin) => toHex([bin.r / bin.n, bin.g / bin.n, bin.b / bin.n]));
}

export function paletteMatch(img: Image, palette: string[], step = 4): number {
  const targets = palette.map(parseHex);
  let near = 0;
  let total = 0;
  for (let y = 0; y < img.height; y += step) {
    for (let x = 0; x < img.width; x += step) {
      const p = pixel(img, x, y);
      total++;
      if (targets.some((t) => colorDistance(p, t) < MATCH_DISTANCE)) near++;
    }
  }
  return total ? near / total : 0;
}

export function skyMatch(img: Image, spec: Pick<ThemeSpec, "environment" | "time" | "palette">, step = 3): number {
  const look = resolveLook(spec);
  const targets = [look.sky.top, look.sky.horizon, look.sky.bottom, look.fog.color, mix(look.sky.top, look.sky.horizon, 0.5), mix(look.sky.horizon, look.fog.color, 0.5)].map(parseHex);
  let near = 0;
  let total = 0;
  for (let y = Math.floor(img.height * 0.04); y < img.height * 0.24; y += step) {
    for (let x = Math.floor(img.width * 0.3); x < img.width * 0.7; x += step) {
      total++;
      if (targets.some((t) => colorDistance(pixel(img, x, y), t) < SKY_DISTANCE)) near++;
    }
  }
  return total ? near / total : 0;
}

export function voidShare(img: Image, expectedDark: string[] = [], cell = 16): number {
  const dark = expectedDark.map(parseHex).filter((c) => Math.max(...c) < 40);
  const top = Math.floor(img.height * 0.45);
  let voids = 0;
  let cells = 0;
  for (let cy = top; cy + cell <= img.height; cy += cell) {
    for (let cx = 0; cx + cell <= img.width; cx += cell) {
      cells++;
      let sum = 0;
      let sq = 0;
      let n = 0;
      let r = 0;
      let g = 0;
      let b = 0;
      for (let y = cy; y < cy + cell; y += 2) {
        for (let x = cx; x < cx + cell; x += 2) {
          const p = pixel(img, x, y);
          const l = 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2];
          sum += l;
          sq += l * l;
          r += p[0];
          g += p[1];
          b += p[2];
          n++;
        }
      }
      const mean = sum / n;
      const sd = Math.sqrt(Math.max(0, sq / n - mean * mean));
      if (mean < 4 && sd < 2) {
        const avg: Rgb = [r / n, g / n, b / n];
        if (!dark.some((d) => colorDistance(avg, d) < 30)) voids++;
      }
    }
  }
  return cells ? voids / cells : 0;
}

export function themeCheck(input: { spec: ThemeSpec; screenshot: Buffer | Uint8Array | null; telemetry: ThemeTelemetry; templateId?: string }): ThemeCheck {
  const { spec } = input;
  const issues: string[] = [];
  const data = input.telemetry?.data ?? null;
  const weather = typeof data?.weather === "string" ? clipWords(data.weather, 24) : null;
  const weatherCount = typeof data?.weatherCount === "number" ? data.weatherCount : null;
  if (spec.weather !== "none" && input.telemetry) {
    if (weather !== spec.weather || !weatherCount) {
      issues.push(
        `The ${spec.weather} weather from the theme isn't on screen (the game reports ${weather ? `"${weather}" with ${weatherCount ?? 0} particles` : "no weather"}). Keep THEME.weather = { kind: "${spec.weather}", density: ${spec.weatherDensity} } in theme.ts and don't remove the world's weather.`,
      );
    }
  }
  let match: number | null = null;
  let sky: number | null = null;
  let closest: { environment: string; match: number } | null = null;
  let voids: number | null = null;
  let dominant: string[] = [];
  if (input.screenshot) {
    let img: Image | null = null;
    try {
      img = decodePng(input.screenshot instanceof Uint8Array ? input.screenshot : new Uint8Array(input.screenshot));
    } catch {
      img = null;
    }
    if (img) {
      const palette = expectedColors(spec);
      match = paletteMatch(img, palette);
      for (const environment of ENVIRONMENTS) {
        if (environment === spec.environment) continue;
        const other = paletteMatch(img, expectedColors({ environment, time: spec.time, palette: spec.palette }), 6);
        if (!closest || other > closest.match) closest = { environment, match: other };
      }
      voids = voidShare(img, palette);
      dominant = dominantColors(img);
      if (input.templateId && SKY_TEMPLATES.has(input.templateId)) {
        sky = skyMatch(img, spec);
        if (sky < SKY_MATCH_MIN) {
          const look = resolveLook(spec);
          issues.push(
            `The sky doesn't show the theme's ${spec.time} ${spec.environment} look (${Math.round(sky * 100)}% of the sky area matches). Keep THEME.sky near top ${look.sky.top}, horizon ${look.sky.horizon} and fog ${look.fog.color}${look.sky.stars > 0 ? `, with stars ${look.sky.stars}` : ""}.`,
          );
        }
      }
      if (match < PALETTE_MATCH_MIN && closest && closest.match - match > PALETTE_GAP_MAX) {
        issues.push(
          `The colors on screen don't read as a ${spec.time} ${spec.environment} world (only ${Math.round(match * 100)}% of the frame is near the theme palette; it looks more like a ${closest.environment} world). Main colors now: ${dominant.slice(0, 4).join(", ")}; the theme wants sky ${palette[1]}, fog ${palette[3]}, ground ${palette[4]}. Restore the sky, fog, light and ground values in theme.ts.`,
        );
      }
      if (voids > VOID_SHARE_MAX) {
        issues.push(
          `About ${Math.round(voids * 100)}% of the lower screen is flat black, which looks unfinished. Something hides the ground or sky there: check THEME.ground/runoff/water colors and that nothing big and unlit covers the view.`,
        );
      }
    }
  }
  const measured = match !== null || !!input.telemetry;
  return {
    state: issues.length ? "warn" : measured ? "pass" : "skip",
    issues,
    metrics: { paletteMatch: match, skyMatch: sky, closest: closest?.environment ?? null, closestMatch: closest?.match ?? null, voidShare: voids, weather, weatherCount, dominant },
  };
}
