import type { BiomeColors, BiomeKind, GroundPattern, Pattern, WeatherKind } from "../kit";

export type Skin = {
  id: string;
  name: string;
  model: string;
  price: number;
  tint?: string;
};

export type MusicSection = { bars: number; pattern: Pattern };

export type Theme = {
  id: string;
  title: string;
  tagline: string;
  words: { coin: string; chaser: string; board: string; run: string; score: string };
  ui: {
    font: string;
    bodyFont: string;
    text: string;
    accent: string;
    accentText: string;
    panel: string;
    panelEdge: string;
    coin: string;
    danger: string;
    good: string;
    logo: [string, string, string];
    logoStroke: string;
  };
  sky: {
    top: string;
    horizon: string;
    bottom: string;
    sun: string;
    sunDirection: [number, number, number];
    sunSize: number;
    clouds: number;
    cloudColor: string;
    stars: number;
  };
  fog: { color: string; near: number; far: number };
  light: { hemiSky: string; hemiGround: string; hemi: number; sun: string; sunIntensity: number; exposure: number };
  grade: {
    saturation: number;
    contrast: number;
    warmth: number;
    vignette: number;
    bloom: { strength: number; radius: number; threshold: number; onPhones: boolean };
  };
  weather: { kind: WeatherKind; density: number; colors: string[] };
  ground: { pattern: GroundPattern; color: string; detail: string; glow: string; glowIntensity: number };
  track: {
    style: "rails" | "road";
    ground: string;
    groundDetail: string;
    rail: string;
    sleeper: string;
    side: string;
    sideEdge: string;
    stripeA: string;
    stripeB: string;
    ramp: string;
  };
  player: { model: string; height: number };
  skins: Skin[];
  chaser: { model: string; height: number; tint: string };
  obstacles: {
    trainFront: string;
    trainMiddle: string[];
    trainTail: string;
    movingFront: string;
    trainWidth: number;
    trainTint?: string;
    low: string;
    lowHeight: number;
    lowTint?: string;
  };
  scenery: {
    buildings: string[];
    buildingScale: number;
    buildingHeight?: number;
    buildingTint?: string;
    setback: number;
    props: string[];
    propScale: number;
    propHeight?: number;
    propTint?: string;
    skyline: string[];
    skylineScale: number;
    skylineHeight?: number;
    skylineTint?: string;
  };
  coin: { model: string; size: number; emissive: string; emissiveIntensity: number };
  powerups: {
    magnet: { label: string; color: string };
    jetpack: { label: string; color: string };
    multiplier: { label: string; color: string };
  };
  board: { color: string; glow: string };
  particles: { coin: string; dust: string; spark: string; jet: string };
  biome: { kind: "none" | BiomeKind; density: number; colors: Partial<BiomeColors> };
  music: { bpm: number; volume: number; sections: MusicSection[] };
  hook: Record<string, string | number | boolean | string[] | number[]>;
};
