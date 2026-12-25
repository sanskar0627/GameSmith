import type { BiomeColors, BiomeKind, Grade, GRADES, GroundPattern, Pattern, UI_THEMES, UiTheme, WeatherKind } from "../kit";

export type Skin = { id: string; name: string; model: string; tint?: string; stars: number };

export type ClipNames = { idle: string; walk: string; run: string; jump: string; fall: string; land: string; die: string; cheer: string };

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

export type LevelLook = {
  sky: SkyLook;
  fog: { color: string; near: number; far: number };
  light: { hemiSky: string; hemiGround: string; hemi: number; sun: string; sunIntensity: number };
  grade: keyof typeof GRADES | Grade;
  gradeTweaks: Grade;
  weather: { kind: WeatherKind; density: number; colors: string[] };
  top: string;
  side: string;
  stone: string;
  stoneSide: string;
  water: string;
  waterDetail: string;
  waterPattern: GroundPattern;
  waterGlow: number;
  waterGlowColor: string;
  decor: string[];
  decorTint?: string;
  decorHeight: number;
  backdrop: string[];
  backdropTint?: string;
  backdropHeight: number;
};

export type MusicSection = { bars: number; pattern: Pattern };

export type Theme = {
  id: string;
  title: string;
  tagline: string;
  words: { coin: string; star: string; heart: string; goal: string; level: string };
  ui: {
    theme: keyof typeof UI_THEMES;
    overrides: Partial<UiTheme>;
    hud: string;
    hudShadow: string;
    logo: [string, string, string];
    logoStroke: string;
    star: string;
    heart: string;
  };
  player: { height: number; clips: ClipNames };
  skins: Skin[];
  enemy: { model: string; height: number; tint: string; walk: string; die: string };
  pickups: {
    coin: string;
    coinSize: number;
    star: string;
    starSize: number;
    heart: string;
    checkpoint: string;
    checkpointHeight: number;
    goal: string;
    goalHeight: number;
    spring: string;
    springHeight: number;
    hazard: string;
    hazardSize: number;
  };
  mover: { top: string; side: string; stripe: string };
  looks: LevelLook[];
  particles: { dust: string; coin: string; star: string; poof: string; hit: string; checkpoint: string };
  biome: { kind: "none" | BiomeKind; density: number; colors: Partial<BiomeColors> };
  music: { bpm: number; volume: number; sections: MusicSection[] };
  hook: Record<string, string | number | boolean | string[] | number[]>;
};
