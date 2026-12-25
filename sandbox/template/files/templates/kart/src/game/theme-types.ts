import type { BiomeColors, BiomeKind, Grade, GRADES, GroundLook, Pattern, UI_THEMES, UiTheme, WeatherKind } from "../kit";

export type Racer = {
  id: string;
  name: string;
  model: string;
  tint?: string;
  color: string;
};

export type ScenerySet = {
  models: string[];
  tint?: string;
  height: number;
  count: number;
  minDistance: number;
  maxDistance: number;
};

export type MusicSection = { bars: number; pattern: Pattern };

export type SkyLook = {
  mode: "physical" | "gradient";
  elevation: number;
  azimuth: number;
  turbidity: number;
  rayleigh: number;
  clouds: number;
  brightness: number;
  envIntensity: number;
  top: string;
  horizon: string;
  bottom: string;
  sun: string;
  sunSize: number;
  cloudColor: string;
  stars: number;
};

export type Theme = {
  id: string;
  title: string;
  tagline: string;
  words: { lap: string; boost: string; drift: string; finish: string; race: string };
  ui: {
    theme: keyof typeof UI_THEMES;
    overrides: Partial<UiTheme>;
    logo: [string, string, string];
    logoStroke: string;
    good: string;
    danger: string;
    position: string[];
  };
  sky: SkyLook;
  fog: { color: string; near: number; far: number };
  light: { hemiSky: string; hemiGround: string; hemi: number; sun: string; sunIntensity: number };
  grade: keyof typeof GRADES | Grade;
  gradeTweaks: Grade;
  bloom: { strength: number; radius: number; threshold: number };
  vignette: number;
  weather: { kind: WeatherKind; density: number; colors: string[] };
  ground: GroundLook;
  runoff: GroundLook;
  track: {
    asphalt: string;
    asphaltDetail: string;
    line: string;
    curbA: string;
    curbB: string;
    wallA: string;
    wallB: string;
    startA: string;
    startB: string;
    pad: string;
    padGlow: string;
  };
  player: Racer;
  rivals: Racer[];
  kartHeight: number;
  colorStrength: number;
  modelYaw: number;
  scenery: {
    trees: ScenerySet;
    bushes: ScenerySet;
    rocks: ScenerySet;
    stands: string;
    standScale: number;
    tents: string[];
    tentScale: number;
    flags: string[];
    flagScale: number;
    billboards: string[];
    billboardScale: number;
    gantry: string;
    gantryScale: number;
  };
  particles: { drift: [string, string, string]; dust: string; boost: string; spark: string; confetti: string };
  biome: { kind: "none" | BiomeKind; density: number; colors: Partial<BiomeColors> };
  music: { bpm: number; volume: number; sections: MusicSection[] };
  hook: Record<string, string | number | boolean | string[] | number[]>;
};
