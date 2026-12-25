import { clipWords } from "@/lib/text";

import { decodePng, type Image } from "../playtest/png";
import measured from "./signatures.generated.json";
import { colorDistance, mix, parseHex, toHex, type Rgb } from "./color";
import { KITS, type EnvironmentKit } from "./kits";
import { effectiveTime, resolveLook } from "./render";
import { ENVIRONMENTS, type Environment, type ThemeSpec } from "./spec";

export type ThemeTelemetry = { data?: Record<string, unknown> } | null | undefined;

export type ThemeCheck = {
  state: "pass" | "warn" | "skip";
  issues: string[];
  metrics: {
    paletteMatch: number | null;
    skyMatch: number | null;
    closest: string | null;
    closestMatch: number | null;
    kitMatch: number | null;
    kitRank: number | null;
    voidShare: number | null;
    weather: string | null;
    weatherCount: number | null;
    dominant: string[];
  };
};

export type KitScore = { environment: Environment; score: number };

export const VOID_SHARE_MAX = 0.12;
const MATCH_DISTANCE = 70;
const SKY_DISTANCE = 90;
export const SKY_MATCH_MIN = 0.2;
const SKY_TEMPLATES = new Set(["runner", "kart"]);
export const KIT_RANK_MAX = 3;
export const KIT_GAP_MAX = 0.12;
export const MEASURED_RANK_MAX = 2;
export const MEASURED_GAP_MAX = 0.05;
export const MEASURED_RUNNER_UP_GAP = 0.08;

const ACHROMATIC_BINS = 5;
const HUE_BINS = 12;
export const SIGNATURE_BINS = ACHROMATIC_BINS + HUE_BINS * 4;
const SHADES: [number, number][] = [
  [0.62, 0.15],
  [0.8, 0.3],
  [1, 0.4],
  [1.12, 0.15],
];

type Weighted = [string | undefined, number];

function signatureBin(r: number, g: number, b: number): { bin: number; hueBin: number; level: number } {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const v = max / 255;
  if (v < 0.1) return { bin: 0, hueBin: -1, level: 0 };
  const s = (max - min) / max;
  if (s < 0.15) return { bin: v < 0.3 ? 1 : v < 0.55 ? 2 : v < 0.78 ? 3 : 4, hueBin: -1, level: 0 };
  const d = max - min;
  let h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = (h * 60) % 360;
  const hueBin = Math.min(HUE_BINS - 1, Math.floor(h / (360 / HUE_BINS)));
  const level = (v < 0.55 ? 0 : 2) + (s < 0.45 ? 0 : 1);
  return { bin: ACHROMATIC_BINS + hueBin * 4 + level, hueBin, level };
}

function addColor(sig: Float64Array, r: number, g: number, b: number, weight: number, spread: number) {
  const { bin, hueBin, level } = signatureBin(r, g, b);
  if (hueBin < 0 || spread <= 0) {
    sig[bin] = sig[bin]! + weight;
    return;
  }
  sig[bin] = sig[bin]! + weight * (1 - spread);
  for (const side of [-1, 1]) {
    const neighbor = ACHROMATIC_BINS + ((hueBin + side + HUE_BINS) % HUE_BINS) * 4 + level;
    sig[neighbor] = sig[neighbor]! + (weight * spread) / 2;
  }
}

function normalize(sig: Float64Array): Float64Array {
  let sum = 0;
  for (const v of sig) sum += v;
  if (sum > 0) for (let i = 0; i < sig.length; i++) sig[i] = sig[i]! / sum;
  return sig;
}

export function imageSignature(img: Image, step = 4): Float64Array {
  const sig = new Float64Array(SIGNATURE_BINS);
  const top = Math.floor(img.height * 0.08);
  for (let y = top; y < img.height; y += step) {
    for (let x = 0; x < img.width; x += step) {
      const [r, g, b] = pixel(img, x, y);
      addColor(sig, r, g, b, 1, 0);
    }
  }
  return normalize(sig);
}

function regionWeights(look: ReturnType<typeof resolveLook>, kit: EnvironmentKit, templateId?: string): Weighted[] {
  const sky: Weighted[] = [
    [look.sky.top, 0.07],
    [mix(look.sky.top, look.sky.horizon, 0.5), 0.06],
    [look.sky.horizon, 0.1],
    [look.fog.color, 0.09],
  ];
  if (templateId === "kart") {
    return [
      ...sky,
      [look.ground.color, 0.17],
      [look.ground.detail, 0.06],
      [look.alt.color, 0.05],
      [look.road.asphalt, 0.2],
      [look.road.detail, 0.05],
      [look.road.curbA, 0.02],
      [look.road.curbB, 0.02],
      [look.road.wallA, 0.03],
      [look.road.wallB, 0.03],
      [look.ground.glow, look.ground.glow ? 0.05 : 0],
      [kit.kart.trees.tint, 0.05],
      [kit.kart.rocks.tint, 0.03],
    ];
  }
  if (templateId === "platformer") {
    return [
      ...sky,
      [look.platform.top, 0.15],
      [look.platform.side, 0.11],
      [look.platform.stone, 0.06],
      [look.platform.stoneSide, 0.04],
      [look.water.color, 0.14],
      [look.water.detail, 0.05],
      [look.water.glowColor, look.water.glow > 0 ? 0.04 : 0],
      [look.ground.color, 0.05],
      [kit.platformer.backdropTint, 0.07],
      [kit.platformer.decorTint, 0.03],
    ];
  }
  return [
    ...sky,
    [look.ground.color, 0.15],
    [look.ground.detail, 0.06],
    [look.alt.color, 0.09],
    [look.alt.detail, 0.03],
    [look.bed.color, 0.15],
    [look.bed.detail, 0.07],
    [look.bed.rail, 0.03],
    [look.bed.sleeper, 0.04],
    [look.ground.glow, look.ground.glow ? 0.05 : 0],
    [kit.runner.buildingTint, 0.1],
    [kit.runner.trainTint, 0.04],
    [kit.runner.propTint, 0.03],
    [kit.runner.skylineTint, 0.03],
  ];
}

export function kitSignature(spec: Pick<ThemeSpec, "environment" | "time" | "palette">, templateId?: string): Float64Array {
  const sig = new Float64Array(SIGNATURE_BINS);
  const look = resolveLook(spec);
  for (const [color, weight] of regionWeights(look, KITS[spec.environment], templateId)) {
    if (!color || weight <= 0) continue;
    for (const [hazed, haze] of [[color, 0.7], [mix(color, look.fog.color, 0.45), 0.3]] as const) {
      const [r, g, b] = parseHex(hazed);
      for (const [shade, share] of SHADES) addColor(sig, Math.min(255, r * shade), Math.min(255, g * shade), Math.min(255, b * shade), weight * share * haze, 0.3);
    }
  }
  return normalize(sig);
}

export function signatureSimilarity(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.sqrt(a[i]! * b[i]!);
  return sum;
}

type SignatureFile = { bins: number; refs: Record<string, number[]> };
export const MEASURED_WEIGHT = 0.7;

export function referenceKey(templateId: string, environment: Environment, time: string): string {
  return `${templateId}/${environment}/${environment === "underwater" ? "day" : effectiveTime(environment, time as ThemeSpec["time"])}`;
}

export function referenceSignature(templateId: string | undefined, environment: Environment, time: string, file: SignatureFile = measured as SignatureFile): number[] | null {
  if (!templateId || file.bins !== SIGNATURE_BINS) return null;
  const key = referenceKey(templateId, environment, time);
  return file.refs[key] ?? (time === "dawn" ? (file.refs[referenceKey(templateId, environment, "dusk")] ?? null) : null);
}

export function averageSignature(images: Image[]): number[] {
  const sum = new Float64Array(SIGNATURE_BINS);
  for (const img of images) {
    const sig = imageSignature(img);
    for (let i = 0; i < sum.length; i++) sum[i] = sum[i]! + sig[i]! / images.length;
  }
  return [...sum].map((v) => Math.round(v * 1e5) / 1e5);
}

export function rankKits(img: Image, spec: Pick<ThemeSpec, "time" | "palette">, templateId?: string, file?: SignatureFile): KitScore[] {
  const seen = imageSignature(img);
  return ENVIRONMENTS.map((environment) => {
    const theory = signatureSimilarity(seen, kitSignature({ environment, time: spec.time, palette: spec.palette }, templateId));
    const ref = referenceSignature(templateId, environment, spec.time, file);
    return { environment, score: ref ? MEASURED_WEIGHT * signatureSimilarity(seen, ref) + (1 - MEASURED_WEIGHT) * theory : theory };
  }).sort((a, b) => b.score - a.score);
}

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
  let kitMatch: number | null = null;
  let kitRank: number | null = null;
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
      const ranked = rankKits(img, spec, input.templateId);
      kitRank = ranked.findIndex((k) => k.environment === spec.environment) + 1;
      kitMatch = ranked[kitRank - 1]?.score ?? null;
      const rival = ranked.find((k) => k.environment !== spec.environment);
      if (rival) closest = { environment: rival.environment, match: rival.score };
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
      const calibrated = referenceSignature(input.templateId, spec.environment, spec.time) !== null;
      const rankMax = calibrated ? MEASURED_RANK_MAX : KIT_RANK_MAX;
      const gapMax = calibrated ? MEASURED_GAP_MAX : KIT_GAP_MAX;
      const gap = closest && kitMatch !== null ? closest.match - kitMatch : 0;
      if ((kitRank > rankMax && gap > gapMax) || (calibrated && kitRank === 2 && gap > MEASURED_RUNNER_UP_GAP)) {
        issues.push(
          `The colors on screen don't read as a ${spec.time} ${spec.environment} world (its color and brightness mix ranks ${kitRank} of ${ENVIRONMENTS.length} kits; it looks more like a ${closest!.environment} world). Main colors now: ${dominant.slice(0, 4).join(", ")}; the theme wants sky ${palette[1]}, fog ${palette[3]}, ground ${palette[4]}. Restore the sky, fog, light and ground values in theme.ts.`,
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
    metrics: { paletteMatch: match, skyMatch: sky, closest: closest?.environment ?? null, closestMatch: closest?.match ?? null, kitMatch, kitRank, voidShare: voids, weather, weatherCount, dominant },
  };
}
