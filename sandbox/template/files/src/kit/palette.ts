import { Color } from "three";

export type Palette = {
  sky: Color;
  ground: Color;
  primary: Color;
  secondary: Color;
  accent: Color;
  glow: Color;
};

export type Harmony = "complementary" | "triadic" | "analogous" | "split";

export function makePalette(seed: number, harmony: Harmony = "triadic"): Palette {
  const base = ((seed * 137.508) % 360 + 360) % 360;
  const offsets: Record<Harmony, [number, number, number]> = {
    complementary: [0, 180, 30],
    triadic: [0, 120, 240],
    analogous: [0, 30, -30],
    split: [0, 150, 210],
  };
  const [a, b, c] = offsets[harmony].map((o) => (base + o + 360) % 360);
  const hsl = (h: number, s: number, l: number) => new Color().setHSL(h / 360, s, l);
  return {
    sky: hsl(a, 0.55, 0.18),
    ground: hsl(b, 0.45, 0.32),
    primary: hsl(a, 0.85, 0.58),
    secondary: hsl(b, 0.8, 0.55),
    accent: hsl(c, 0.95, 0.62),
    glow: hsl(c, 1, 0.75),
  };
}

export function paletteFrom(hex: { sky: string; ground: string; primary: string; secondary: string; accent: string; glow: string }): Palette {
  return {
    sky: new Color(hex.sky),
    ground: new Color(hex.ground),
    primary: new Color(hex.primary),
    secondary: new Color(hex.secondary),
    accent: new Color(hex.accent),
    glow: new Color(hex.glow),
  };
}

export const PRESETS = {
  sunsetIslands: makePalette(7, "split"),
  neonNight: makePalette(3, "triadic"),
  candyMeadow: makePalette(11, "analogous"),
  deepSea: makePalette(5, "complementary"),
} satisfies Record<string, Palette>;
