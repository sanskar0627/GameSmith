import { z } from "zod";

export const ENVIRONMENTS = ["meadow", "city", "snow", "desert", "lava", "jungle", "neon", "space", "underwater", "autumn", "haunted"] as const;
export const TIMES = ["day", "dusk", "night", "dawn"] as const;
export const WEATHERS = ["none", "snow", "rain", "embers", "ash", "leaves", "sparks", "bubbles", "dust", "fireflies", "petals"] as const;
export const MOODS = ["upbeat", "driving", "chill", "epic", "spooky", "dreamy"] as const;
export const HUDS = ["arcade", "glass", "neon", "storybook", "minimal", "candy"] as const;

export type Environment = (typeof ENVIRONMENTS)[number];
export type TimeOfDay = (typeof TIMES)[number];
export type WeatherKind = (typeof WEATHERS)[number];
export type Mood = (typeof MOODS)[number];
export type HudSkin = (typeof HUDS)[number];

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const short = (max: number) => z.string().trim().min(1).max(max);

export const themeSpecSchema = z.object({
  environment: z.enum(ENVIRONMENTS),
  time: z.enum(TIMES),
  weather: z.enum(WEATHERS),
  weatherDensity: z.number().min(0).max(1),
  title: short(40),
  tagline: short(90),
  palette: z.object({ primary: hex, accent: hex }),
  hero: short(40),
  heroModel: z.string().max(80).optional(),
  rival: short(40),
  words: z
    .object({
      coin: short(18).optional(),
      chaser: short(24).optional(),
      board: short(18).optional(),
      boost: short(18).optional(),
      star: short(18).optional(),
      goal: short(18).optional(),
      level: short(18).optional(),
    })
    .default({}),
  props: z.array(short(30)).max(6).default([]),
  music: z.enum(MOODS),
  hud: z.enum(HUDS),
  hook: short(240),
});

export type ThemeSpec = z.infer<typeof themeSpecSchema>;

export const looseThemeSpecSchema = z
  .object({
    environment: z.string(),
    time: z.string(),
    weather: z.string(),
    weatherDensity: z.union([z.number(), z.string()]),
    title: z.string(),
    tagline: z.string(),
    palette: z.object({ primary: z.string().optional(), accent: z.string().optional() }).partial(),
    hero: z.string(),
    heroModel: z.string(),
    rival: z.string(),
    words: z
      .object({ coin: z.string(), chaser: z.string(), board: z.string(), boost: z.string(), star: z.string(), goal: z.string(), level: z.string() })
      .partial(),
    props: z.array(z.string()),
    music: z.string(),
    hud: z.string(),
    hook: z.string(),
  })
  .partial();

export type LooseThemeSpec = z.infer<typeof looseThemeSpecSchema>;

export const THEME_SPEC_PATH = "src/game/.theme.json";
