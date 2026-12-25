import type { Environment, TimeOfDay, WeatherKind } from "./spec";

export type GroundPattern = "plain" | "water" | "grass" | "snow" | "sand" | "dunes" | "rock" | "cracks" | "lava" | "grid" | "seabed" | "moon" | "leaves" | "tiles" | "jungle";
export type GroundLook = { pattern: GroundPattern; color: string; detail: string; glow?: string; glowIntensity?: number };
export type GradePreset = "neutral" | "golden" | "moonlit" | "cinematic" | "vivid" | "noir" | "dreamy" | "retro" | "neon" | "bleak";

export type EnvLook = {
  sky: { top: string; horizon: string; bottom: string; sun: string; sunSize: number; elevation: number; azimuth: number; clouds: number; stars: number; physical: boolean };
  fog: { color: string; thick: number };
  light: { hemiSky: string; hemiGround: string; sun: string; strength: number };
  grade: GradePreset;
  warmth: number;
  saturation: number;
  bloom: number;
  ground: GroundLook;
  alt: GroundLook;
  bed: { color: string; detail: string; rail: string; sleeper: string };
  platform: { top: string; side: string; stone: string; stoneSide: string };
  water: { color: string; detail: string; pattern: GroundPattern; glow: number; glowColor?: string };
  road: { asphalt: string; detail: string; line: string; curbA: string; curbB: string; wallA: string; wallB: string };
};

export type RunnerKit = {
  trainFront: string;
  trainMiddle: string[];
  trainTail: string;
  trainTint?: string;
  low: string;
  lowHeight: number;
  lowTint?: string;
  buildings: string[];
  buildingHeight?: number;
  buildingScale: number;
  buildingTint?: string;
  setback: number;
  props: string[];
  propHeight?: number;
  propScale: number;
  propTint?: string;
  skyline: string[];
  skylineHeight?: number;
  skylineScale: number;
  skylineTint?: string;
  style: "rails" | "road";
  chaser: string;
  chaserTint: string;
  skins: string[];
};

export type ScenerySetKit = { models: string[]; tint?: string; height: number; count: number; minDistance: number; maxDistance: number };

export type KartKit = {
  trees: ScenerySetKit;
  bushes: ScenerySetKit;
  rocks: ScenerySetKit;
  stands: string;
  tents: string[];
  flags: string[];
  billboards: string[];
  gantry: string;
  karts: string[];
};

export type PlatformerKit = {
  decor: string[];
  decorTint?: string;
  backdrop: string[];
  backdropTint?: string;
  backdropHeight: number;
  enemy: { model: string; tint: string; walk: string; die: string; height: number };
};

export type BiomeKind = "underwater" | "lava";
export type BiomeKit = { kind: BiomeKind; density: number; coral?: string[]; kelp?: string; rock?: string; obsidian?: string };

export type EnvironmentKit = {
  id: Environment;
  look: EnvLook;
  biome?: BiomeKit;
  fixedTime?: TimeOfDay;
  weatherColors: Partial<Record<WeatherKind, string[]>>;
  runner: RunnerKit;
  kart: KartKit;
  platformer: PlatformerKit;
};

const KARTS = ["kenney-car/kart-oobi", "kenney-car/kart-oodi", "kenney-car/kart-ooli", "kenney-car/kart-oopi", "kenney-car/kart-oozi"];
const RACING = {
  stands: "kenney-racing/grand-stand-covered",
  tents: ["kenney-racing/tent-long", "kenney-racing/tent"],
  flags: ["kenney-racing/flag-checkers", "kenney-racing/flag-red", "kenney-racing/flag-green"],
  billboards: ["kenney-racing/billboard", "kenney-racing/billboard-low"],
  gantry: "kenney-racing/overhead-lights",
};
const SLIME = { model: "quaternius-monsters/slime", walk: "Slime_Walk", die: "Slime_Death", height: 1 };
const CITY_SKINS = ["quaternius-characters/casual-female", "quaternius-characters/casual2-male", "quaternius-characters/ninja-male", "quaternius-characters/worker-female", "quaternius-characters/knight-male", "quaternius-characters/pirate-female", "quaternius-characters/wizard"];

const set = (models: string[], height: number, count: number, minDistance: number, maxDistance: number, tint?: string): ScenerySetKit => ({ models, tint, height, count, minDistance, maxDistance });

export const KITS: Record<Environment, EnvironmentKit> = {
  meadow: {
    id: "meadow",
    look: {
      sky: { top: "#3f8ee8", horizon: "#cfe8ff", bottom: "#9fc27a", sun: "#fff1c4", sunSize: 0.03, elevation: 34, azimuth: 200, clouds: 0.5, stars: 0, physical: true },
      fog: { color: "#c4e2f5", thick: 0 },
      light: { hemiSky: "#e6f4ff", hemiGround: "#6d8a4a", sun: "#fff2d6", strength: 1 },
      grade: "vivid",
      warmth: 0.12,
      saturation: 1.12,
      bloom: 0.3,
      ground: { pattern: "grass", color: "#5fae3e", detail: "#4b9531" },
      alt: { pattern: "sand", color: "#e3cf9a", detail: "#cdb57c" },
      bed: { color: "#8f8271", detail: "#6f6353", rail: "#c9ced6", sleeper: "#6b4a33" },
      platform: { top: "#6fd04a", side: "#b97a45", stone: "#c9c2b6", stoneSide: "#8f877c" },
      water: { color: "#2273b8", detail: "#1b5f9e", pattern: "water", glow: 0 },
      road: { asphalt: "#4a4d55", detail: "#3a3c43", line: "#f4f4f0", curbA: "#e8333b", curbB: "#f7f7f2", wallA: "#1f4fbf", wallB: "#f4f4f0" },
    },
    weatherColors: {},
    runner: {
      trainFront: "kenney-train/train-locomotive-passenger-a",
      trainMiddle: ["kenney-train/train-carriage-wood", "kenney-train/train-carriage-box"],
      trainTail: "kenney-train/train-carriage-wood",
      low: "kenney-graveyard/hay-bale",
      lowHeight: 1.05,
      buildings: ["kenney-city-suburban/building-type-a", "kenney-city-suburban/building-type-b", "kenney-city-suburban/building-type-c", "kenney-city-suburban/building-type-d", "kenney-nature/tree-oak", "kenney-nature/tree-default"],
      buildingHeight: 8,
      buildingScale: 1,
      setback: 10,
      props: ["kenney-nature/plant-bush-large", "kenney-nature/fence-simple", "kenney-nature/flower-red-a"],
      propHeight: 1.1,
      propScale: 1,
      skyline: ["kenney-nature/tree-detailed", "kenney-nature/tree-fat"],
      skylineHeight: 14,
      skylineScale: 1,
      style: "rails",
      chaser: "quaternius-characters/worker-male",
      chaserTint: "#ffffff",
      skins: CITY_SKINS,
    },
    kart: {
      trees: set(["kenney-platformer/tree", "kenney-nature/tree-oak", "kenney-nature/tree-cone", "kenney-nature/tree-detailed"], 9, 120, 16, 90),
      bushes: set(["kenney-nature/plant-bush-large", "kenney-nature/plant-bush-detailed"], 1.8, 80, 13, 40),
      rocks: set(["kenney-nature/rock-large-a", "kenney-nature/rock-tall-b"], 2.4, 24, 14, 70),
      ...RACING,
      karts: KARTS,
    },
    platformer: {
      decor: ["kenney-platformer/tree", "kenney-platformer/flowers-tall", "kenney-platformer/mushrooms", "kenney-platformer/grass", "kenney-platformer/rocks", "kenney-platformer/fence-straight"],
      backdrop: ["kenney-nature/cliff-large-rock", "kenney-pirate/rocks-a", "kenney-pirate/rocks-b"],
      backdropTint: "#a8c890",
      backdropHeight: 16,
      enemy: { ...SLIME, tint: "#9cff6a" },
    },
  },
  city: {
    id: "city",
    look: {
      sky: { top: "#3f8ee8", horizon: "#bfe3ff", bottom: "#e9d6b8", sun: "#fff1c4", sunSize: 0.035, elevation: 34, azimuth: 205, clouds: 0.55, stars: 0, physical: true },
      fog: { color: "#c9e4f7", thick: 0 },
      light: { hemiSky: "#dff1ff", hemiGround: "#8a7a63", sun: "#fff0d6", strength: 1 },
      grade: "vivid",
      warmth: 0.12,
      saturation: 1.14,
      bloom: 0.35,
      ground: { pattern: "plain", color: "#908b81", detail: "#7d776e" },
      alt: { pattern: "tiles", color: "#b9b2a6", detail: "#e8e1d4" },
      bed: { color: "#8f8271", detail: "#6f6353", rail: "#c9ced6", sleeper: "#6b4a33" },
      platform: { top: "#a3acb8", side: "#5d6670", stone: "#c9c2b6", stoneSide: "#8f877c" },
      water: { color: "#2b6a9e", detail: "#20557f", pattern: "water", glow: 0 },
      road: { asphalt: "#4a4d55", detail: "#3a3c43", line: "#f4f4f0", curbA: "#e8333b", curbB: "#f7f7f2", wallA: "#1f4fbf", wallB: "#f4f4f0" },
    },
    weatherColors: {},
    runner: {
      trainFront: "kenney-train/train-electric-subway-a",
      trainMiddle: ["kenney-train/train-electric-subway-b"],
      trainTail: "kenney-train/train-electric-subway-c",
      low: "kenney-city-roads/construction-barrier",
      lowHeight: 1.05,
      buildings: [
        "kenney-city-commercial/building-a",
        "kenney-city-commercial/building-b",
        "kenney-city-commercial/building-d",
        "kenney-city-commercial/building-f",
        "kenney-city-commercial/building-g",
        "kenney-city-commercial/building-h",
        "kenney-city-commercial/building-i",
        "kenney-city-commercial/building-l",
        "kenney-city-commercial/building-m",
        "kenney-city-commercial/building-skyscraper-b",
        "kenney-city-commercial/building-skyscraper-d",
      ],
      buildingScale: 7.5,
      setback: 10,
      props: ["kenney-city-roads/light-curved", "kenney-city-roads/construction-cone", "kenney-city-roads/dumpster"],
      propScale: 4.2,
      skyline: ["kenney-city-commercial/low-detail-building-a", "kenney-city-commercial/low-detail-building-c", "kenney-city-commercial/low-detail-building-h", "kenney-city-commercial/low-detail-building-wide-a"],
      skylineScale: 14,
      style: "rails",
      chaser: "quaternius-characters/worker-male",
      chaserTint: "#ffffff",
      skins: CITY_SKINS,
    },
    kart: {
      trees: set(["kenney-city-commercial/building-a", "kenney-city-commercial/building-g", "kenney-city-commercial/building-skyscraper-b", "kenney-city-commercial/building-l"], 22, 60, 26, 110),
      bushes: set(["kenney-city-roads/light-curved", "kenney-city-roads/construction-cone"], 3, 50, 12, 30),
      rocks: set(["kenney-city-suburban/tree-large", "kenney-city-suburban/planter"], 5, 40, 14, 60),
      ...RACING,
      karts: KARTS,
    },
    platformer: {
      decor: ["kenney-city-roads/light-curved", "kenney-city-roads/construction-cone", "kenney-city-roads/dumpster", "kenney-city-suburban/planter", "kenney-city-suburban/tree-small"],
      backdrop: ["kenney-city-commercial/building-skyscraper-b", "kenney-city-commercial/building-skyscraper-d", "kenney-city-commercial/building-l", "kenney-city-commercial/building-m"],
      backdropHeight: 30,
      enemy: { ...SLIME, tint: "#ff8a5a" },
    },
  },
  snow: {
    id: "snow",
    look: {
      sky: { top: "#5f9bd6", horizon: "#e3f1ff", bottom: "#f4f8fc", sun: "#fffaf0", sunSize: 0.03, elevation: 24, azimuth: 150, clouds: 0.45, stars: 0, physical: true },
      fog: { color: "#dbe9f6", thick: 0.25 },
      light: { hemiSky: "#f0f7ff", hemiGround: "#9fb3c8", sun: "#fff6ea", strength: 1 },
      grade: "dreamy",
      warmth: -0.12,
      saturation: 1.02,
      bloom: 0.4,
      ground: { pattern: "snow", color: "#eef4fa", detail: "#c9d9ea" },
      alt: { pattern: "snow", color: "#f7fbff", detail: "#d6e3f0" },
      bed: { color: "#cfdbe6", detail: "#a9bacb", rail: "#dfe6ee", sleeper: "#5a4636" },
      platform: { top: "#f4f8ff", side: "#7d8fb0", stone: "#b9d2ea", stoneSide: "#6f8bab" },
      water: { color: "#8cc8e8", detail: "#bfe3f5", pattern: "water", glow: 0 },
      road: { asphalt: "#5a6270", detail: "#4a5160", line: "#ffffff", curbA: "#3f8ee8", curbB: "#ffffff", wallA: "#ffffff", wallB: "#9fd3ff" },
    },
    weatherColors: { snow: ["#ffffff", "#e6f2ff"] },
    runner: {
      trainFront: "kenney-train/train-electric-bullet-a",
      trainMiddle: ["kenney-train/train-electric-bullet-b"],
      trainTail: "kenney-train/train-electric-bullet-c",
      trainTint: "#e6f0ff",
      low: "kenney-nature/log-large",
      lowHeight: 1.0,
      lowTint: "#d8c8b8",
      buildings: ["kenney-platformer/tree-pine-snow", "kenney-platformer/tree-snow", "kenney-platformer/tree-pine-snow-small", "kenney-nature/tree-pine-tall-d"],
      buildingHeight: 11,
      buildingScale: 1,
      buildingTint: "#f4f8ff",
      setback: 11,
      props: ["kenney-platformer/block-snow", "kenney-nature/rock-small-a", "kenney-nature/stump-old"],
      propHeight: 1.1,
      propScale: 1,
      propTint: "#eaf2fb",
      skyline: ["kenney-platformer/tree-pine-snow", "kenney-platformer/tree-snow"],
      skylineHeight: 22,
      skylineScale: 1,
      style: "rails",
      chaser: "kenney-cube-pets/animal-yeti",
      chaserTint: "#ffffff",
      skins: ["kenney-cube-pets/animal-fox", "kenney-cube-pets/animal-penguin", "kenney-cube-pets/animal-polar", "quaternius-characters/casual-female", "quaternius-characters/viking-male", "quaternius-characters/elf", "quaternius-characters/knight-male"],
    },
    kart: {
      trees: set(["kenney-platformer/tree-pine-snow", "kenney-platformer/tree-snow", "kenney-nature/tree-pine-tall-d", "kenney-nature/tree-pine-tall-b"], 10, 130, 16, 90),
      bushes: set(["kenney-platformer/block-snow", "kenney-nature/rock-small-a"], 1.6, 60, 13, 40, "#f2f7fd"),
      rocks: set(["kenney-platformer/tree-pine-snow", "kenney-platformer/block-snow"], 18, 30, 40, 120),
      ...RACING,
      karts: KARTS,
    },
    platformer: {
      decor: ["kenney-platformer/tree-pine-snow", "kenney-platformer/tree-snow", "kenney-platformer/tree-pine-snow-small", "kenney-platformer/rocks", "kenney-platformer/block-snow"],
      backdrop: ["kenney-platformer/tree-pine-snow", "kenney-platformer/tree-snow", "kenney-platformer/block-snow"],
      backdropHeight: 16,
      enemy: { ...SLIME, tint: "#8fdcff" },
    },
  },
  desert: {
    id: "desert",
    look: {
      sky: { top: "#3b8fd8", horizon: "#f6dcb0", bottom: "#e6c08a", sun: "#fff0cc", sunSize: 0.04, elevation: 40, azimuth: 210, clouds: 0.15, stars: 0, physical: true },
      fog: { color: "#f0d6aa", thick: 0.1 },
      light: { hemiSky: "#fff3dc", hemiGround: "#b07a4a", sun: "#fff0d0", strength: 1.05 },
      grade: "golden",
      warmth: 0.25,
      saturation: 1.1,
      bloom: 0.3,
      ground: { pattern: "dunes", color: "#e6bf7e", detail: "#c99858" },
      alt: { pattern: "sand", color: "#f0d49c", detail: "#d8b478" },
      bed: { color: "#c8a070", detail: "#a8804e", rail: "#cfc4b4", sleeper: "#6b4a33" },
      platform: { top: "#e8b25a", side: "#b4562e", stone: "#d08a5a", stoneSide: "#92482a" },
      water: { color: "#2fa6b8", detail: "#1f8a9c", pattern: "water", glow: 0 },
      road: { asphalt: "#6a5a4a", detail: "#5a4a3c", line: "#fff2d6", curbA: "#d9542a", curbB: "#fff2d6", wallA: "#b4562e", wallB: "#f0d49c" },
    },
    weatherColors: { dust: ["#f1d7a6", "#d9b47a"] },
    runner: {
      trainFront: "kenney-train/train-diesel-box-a",
      trainMiddle: ["kenney-train/train-carriage-container-red", "kenney-train/train-carriage-container-blue", "kenney-train/train-carriage-tank"],
      trainTail: "kenney-train/train-diesel-box-b",
      low: "kenney-nature/rock-large-a",
      lowHeight: 1.0,
      lowTint: "#e0a070",
      buildings: ["kenney-nature/rock-tall-a", "kenney-nature/cliff-block-rock", "kenney-nature/cactus-tall", "kenney-nature/rock-tall-b"],
      buildingHeight: 9,
      buildingScale: 1,
      buildingTint: "#f0b07a",
      setback: 11,
      props: ["kenney-nature/cactus-tall", "kenney-nature/cactus-short", "kenney-nature/rock-small-b"],
      propHeight: 2.2,
      propScale: 1,
      skyline: ["kenney-nature/cliff-large-rock", "kenney-nature/cliff-block-rock"],
      skylineHeight: 30,
      skylineScale: 1,
      skylineTint: "#e89a62",
      style: "rails",
      chaser: "quaternius-characters/cowboy-male",
      chaserTint: "#ffffff",
      skins: ["quaternius-characters/cowboy-male", "quaternius-characters/casual2-female", "quaternius-characters/ninja-female", "quaternius-characters/pirate-male", "quaternius-characters/suit-female", "kenney-cube-pets/animal-lion", "quaternius-characters/wizard"],
    },
    kart: {
      trees: set(["kenney-nature/cactus-tall", "kenney-nature/cactus-short", "kenney-nature/tree-palm-tall"], 6, 90, 16, 80),
      bushes: set(["kenney-nature/rock-small-b", "kenney-nature/plant-bush-small"], 1.4, 60, 13, 40, "#d8c088"),
      rocks: set(["kenney-nature/cliff-large-rock", "kenney-nature/rock-tall-a", "kenney-nature/cliff-block-rock"], 16, 30, 40, 120, "#e8a26a"),
      ...RACING,
      karts: KARTS,
    },
    platformer: {
      decor: ["kenney-nature/cactus-tall", "kenney-nature/cactus-short", "kenney-platformer/rocks", "kenney-platformer/barrel", "kenney-platformer/sign"],
      backdrop: ["kenney-nature/cliff-large-rock", "kenney-pirate/rocks-sand-a", "kenney-pirate/rocks-sand-b"],
      backdropTint: "#f0b07a",
      backdropHeight: 22,
      enemy: { ...SLIME, tint: "#ffcf7a" },
    },
  },
  lava: {
    id: "lava",
    fixedTime: "dusk",
    biome: { kind: "lava", density: 1, rock: "#1e1716", obsidian: "#221c2a" },
    look: {
      sky: { top: "#1c0a10", horizon: "#ff5a1f", bottom: "#2a0e0a", sun: "#ff9a4a", sunSize: 0.06, elevation: 5, azimuth: 200, clouds: 0.35, stars: 0, physical: false },
      fog: { color: "#5a1e12", thick: 0.3 },
      light: { hemiSky: "#ffcaa0", hemiGround: "#5a2414", sun: "#ffa060", strength: 1 },
      grade: "cinematic",
      warmth: 0.3,
      saturation: 1.15,
      bloom: 0.85,
      ground: { pattern: "cracks", color: "#2e2422", detail: "#1c1514", glow: "#ff6a1a", glowIntensity: 1.8 },
      alt: { pattern: "lava", color: "#3a2a26", detail: "#241a18", glow: "#ff7a1f", glowIntensity: 1.6 },
      bed: { color: "#3a2e2a", detail: "#241c1a", rail: "#8a7a70", sleeper: "#2a1a14" },
      platform: { top: "#8e6e5e", side: "#5a4238", stone: "#9a7e6e", stoneSide: "#644c40" },
      water: { color: "#3a2420", detail: "#241614", pattern: "lava", glow: 1.6, glowColor: "#ff6a1a" },
      road: { asphalt: "#6a5c58", detail: "#584c48", line: "#ffb03a", curbA: "#ff5a1f", curbB: "#2a2020", wallA: "#5a2a1a", wallB: "#ff7a2a" },
    },
    weatherColors: { embers: ["#ffb03a", "#ff5a1a"], ash: ["#6a605a", "#3a3430"] },
    runner: {
      trainFront: "kenney-train/train-locomotive-a",
      trainMiddle: ["kenney-train/train-carriage-coal", "kenney-train/train-carriage-dirt"],
      trainTail: "kenney-train/train-carriage-coal",
      trainTint: "#c8a090",
      low: "kenney-nature/rock-large-a",
      lowHeight: 1.0,
      lowTint: "#4a3a36",
      buildings: ["kenney-nature/rock-tall-a", "kenney-nature/rock-tall-c", "kenney-nature/cliff-block-rock", "kenney-nature/rock-tall-e"],
      buildingHeight: 10,
      buildingScale: 1,
      buildingTint: "#a07a6c",
      setback: 11,
      props: ["kenney-graveyard/fire-basket", "kenney-nature/campfire-stones", "kenney-nature/rock-small-c"],
      propHeight: 0.9,
      propScale: 1,
      propTint: "#7a5a50",
      skyline: ["kenney-nature/cliff-large-rock", "kenney-nature/rock-tall-a"],
      skylineHeight: 38,
      skylineScale: 1,
      skylineTint: "#3a2420",
      style: "rails",
      chaser: "kenney-cube-pets/animal-crystal-golem",
      chaserTint: "#ff8a5a",
      skins: ["quaternius-characters/knight-golden-female", "quaternius-characters/ninja-male", "quaternius-characters/viking-male", "kenney-cube-pets/animal-dragon", "quaternius-characters/goblin-male", "quaternius-characters/soldier-female", "quaternius-characters/wizard"],
    },
    kart: {
      trees: set(["kenney-nature/rock-tall-a", "kenney-nature/rock-tall-c", "kenney-nature/rock-tall-e"], 8, 110, 16, 90, "#5a4440"),
      bushes: set(["kenney-graveyard/fire-basket", "kenney-nature/campfire-stones"], 1.2, 50, 13, 34, "#ffffff"),
      rocks: set(["kenney-nature/cliff-large-rock", "kenney-nature/cliff-block-rock"], 22, 26, 45, 130, "#3a2622"),
      ...RACING,
      karts: KARTS,
    },
    platformer: {
      decor: ["kenney-nature/rock-tall-a", "kenney-nature/rock-small-c", "kenney-graveyard/fire-basket", "kenney-platformer/rocks", "kenney-nature/campfire-stones"],
      decorTint: "#7a5a50",
      backdrop: ["kenney-nature/cliff-large-rock", "kenney-nature/rock-tall-a", "kenney-pirate/rocks-b"],
      backdropTint: "#7a5448",
      backdropHeight: 26,
      enemy: { ...SLIME, tint: "#ff6a3a" },
    },
  },
  jungle: {
    id: "jungle",
    look: {
      sky: { top: "#4a9ee0", horizon: "#d8f0c8", bottom: "#6a9a4a", sun: "#fff4c8", sunSize: 0.03, elevation: 36, azimuth: 160, clouds: 0.5, stars: 0, physical: true },
      fog: { color: "#b8dcb0", thick: 0.25 },
      light: { hemiSky: "#eaffd8", hemiGround: "#3a5a2a", sun: "#fff4d0", strength: 1 },
      grade: "vivid",
      warmth: 0.1,
      saturation: 1.18,
      bloom: 0.3,
      ground: { pattern: "jungle", color: "#3f8a34", detail: "#2c6a26" },
      alt: { pattern: "sand", color: "#9a7650", detail: "#7a5a3a" },
      bed: { color: "#7a5a3a", detail: "#5a4028", rail: "#b8b0a0", sleeper: "#4a3020" },
      platform: { top: "#4fb83a", side: "#7a5232", stone: "#8f9a7c", stoneSide: "#5e6650" },
      water: { color: "#2a8a7a", detail: "#1f6e62", pattern: "water", glow: 0 },
      road: { asphalt: "#5a4a3a", detail: "#4a3c2e", line: "#f4e8c8", curbA: "#e8a52a", curbB: "#3a6a2a", wallA: "#6a4a2a", wallB: "#a8c868" },
    },
    weatherColors: { fireflies: ["#e8ff7a", "#a8ff5a"], leaves: ["#4fa83a", "#2f7a26", "#a8c848"] },
    runner: {
      trainFront: "kenney-train/train-locomotive-b",
      trainMiddle: ["kenney-train/train-carriage-lumber", "kenney-train/train-carriage-wood"],
      trainTail: "kenney-train/train-carriage-flatbed-wood",
      low: "kenney-nature/log-large",
      lowHeight: 1.0,
      buildings: ["kenney-nature/tree-palm-tall", "kenney-nature/tree-palm-detailed-tall", "kenney-nature/tree-fat", "kenney-nature/tree-oak-dark", "kenney-nature/statue-head"],
      buildingHeight: 11,
      buildingScale: 1,
      setback: 10,
      props: ["kenney-nature/plant-bush-large", "kenney-nature/statue-column-damaged", "kenney-nature/mushroom-red-tall"],
      propHeight: 1.6,
      propScale: 1,
      skyline: ["kenney-nature/tree-default-dark", "kenney-nature/tree-fat-darkh"],
      skylineHeight: 22,
      skylineScale: 1,
      style: "rails",
      chaser: "kenney-cube-pets/animal-monkey",
      chaserTint: "#8a6a5a",
      skins: ["quaternius-characters/casual2-male", "kenney-cube-pets/animal-monkey", "kenney-cube-pets/animal-tiger", "quaternius-characters/ninja-female", "quaternius-characters/pirate-male", "kenney-cube-pets/animal-parrot", "quaternius-characters/elf"],
    },
    kart: {
      trees: set(["kenney-nature/tree-palm-tall", "kenney-nature/tree-palm-detailed-tall", "kenney-nature/tree-fat", "kenney-nature/tree-oak-dark"], 10, 150, 15, 90),
      bushes: set(["kenney-nature/plant-bush-large", "kenney-nature/plant-bush-detailed", "kenney-nature/grass-large"], 2, 110, 12, 40, "#5fb840"),
      rocks: set(["kenney-nature/statue-head", "kenney-nature/statue-column-damaged", "kenney-nature/rock-tall-a"], 5, 26, 16, 70, "#a8b890"),
      ...RACING,
      karts: KARTS,
    },
    platformer: {
      decor: ["kenney-nature/tree-palm-short", "kenney-nature/plant-bush-large", "kenney-nature/statue-head", "kenney-nature/mushroom-red-tall", "kenney-platformer/grass", "kenney-nature/flower-yellow-a"],
      backdrop: ["kenney-nature/tree-palm-tall", "kenney-nature/tree-fat", "kenney-pirate/palm-straight", "kenney-nature/cliff-large-rock"],
      backdropTint: "#9ad88a",
      backdropHeight: 20,
      enemy: { ...SLIME, tint: "#c8ff4a" },
    },
  },
  neon: {
    id: "neon",
    fixedTime: "night",
    look: {
      sky: { top: "#07021a", horizon: "#7a1a9a", bottom: "#12051f", sun: "#ff5cf0", sunSize: 0.09, elevation: 6, azimuth: 180, clouds: 0, stars: 0.7, physical: false },
      fog: { color: "#2a0a3e", thick: 0.15 },
      light: { hemiSky: "#c8a8ff", hemiGround: "#3a1a5a", sun: "#ff8af0", strength: 1.1 },
      grade: "neon",
      warmth: -0.1,
      saturation: 1.2,
      bloom: 0.95,
      ground: { pattern: "grid", color: "#241046", detail: "#2e1656", glow: "#ff2fd6", glowIntensity: 1.6 },
      alt: { pattern: "tiles", color: "#1e1236", detail: "#3df2ff", glow: "#3df2ff", glowIntensity: 1.2 },
      bed: { color: "#1a1030", detail: "#120a24", rail: "#3df2ff", sleeper: "#2a1a4a" },
      platform: { top: "#4e3e86", side: "#2a1e54", stone: "#5e4e96", stoneSide: "#30265e" },
      water: { color: "#12051f", detail: "#1e0a34", pattern: "grid", glow: 1.5, glowColor: "#ff2fd6" },
      road: { asphalt: "#4a3e74", detail: "#3c3262", line: "#3df2ff", curbA: "#ff3df2", curbB: "#1a0a2e", wallA: "#3df2ff", wallB: "#ff3df2" },
    },
    weatherColors: { sparks: ["#7ff6ff", "#ff5cf0"], rain: ["#b8a8ff", "#ff8af0"] },
    runner: {
      trainFront: "kenney-train/train-electric-bullet-a",
      trainMiddle: ["kenney-train/train-electric-bullet-b"],
      trainTail: "kenney-train/train-electric-bullet-c",
      trainTint: "#c8b0ff",
      low: "kenney-city-roads/construction-barrier",
      lowHeight: 1.05,
      lowTint: "#ff8af0",
      buildings: ["kenney-city-commercial/building-skyscraper-a", "kenney-city-commercial/building-skyscraper-b", "kenney-city-commercial/building-skyscraper-d", "kenney-city-commercial/building-l", "kenney-city-commercial/building-m"],
      buildingScale: 7.5,
      buildingTint: "#7a64c8",
      setback: 10,
      props: ["kenney-city-roads/light-square", "kenney-city-roads/traffic-light", "kenney-city-roads/sign-highway"],
      propScale: 4.2,
      propTint: "#c8a8ff",
      skyline: ["kenney-city-commercial/low-detail-building-a", "kenney-city-commercial/low-detail-building-c", "kenney-city-commercial/low-detail-building-h"],
      skylineScale: 16,
      skylineTint: "#3a2a6a",
      style: "road",
      chaser: "quaternius-robot/robot",
      chaserTint: "#c8f0ff",
      skins: ["quaternius-characters/ninja-female", "quaternius-characters/suit-male", "quaternius-characters/casual3-female", "kenney-mini-characters/character-robot", "quaternius-characters/soldier-male", "quaternius-characters/ninja-male", "quaternius-characters/wizard"],
    },
    kart: {
      trees: set(["kenney-city-commercial/building-skyscraper-a", "kenney-city-commercial/building-skyscraper-b", "kenney-city-commercial/building-skyscraper-d"], 30, 60, 30, 120, "#6a54b8"),
      bushes: set(["kenney-racing/light-post-modern", "kenney-city-roads/light-square"], 6, 40, 12, 26, "#c8a8ff"),
      rocks: set(["kenney-city-commercial/low-detail-building-a", "kenney-city-commercial/low-detail-building-h"], 40, 30, 80, 160, "#3a2a6a"),
      ...RACING,
      karts: ["kenney-car/race-future", "kenney-car/race-future", "kenney-car/race-future", "kenney-car/race-future", "kenney-car/race-future"],
    },
    platformer: {
      decor: ["kenney-city-roads/light-square", "kenney-city-roads/traffic-light", "kenney-city-roads/construction-light", "kenney-platformer/crate-item"],
      decorTint: "#c8a8ff",
      backdrop: ["kenney-city-commercial/building-skyscraper-a", "kenney-city-commercial/building-skyscraper-b", "kenney-city-commercial/building-skyscraper-d"],
      backdropTint: "#6a54b8",
      backdropHeight: 40,
      enemy: { ...SLIME, tint: "#ff5cf0" },
    },
  },
  space: {
    id: "space",
    fixedTime: "night",
    look: {
      sky: { top: "#04020c", horizon: "#24164e", bottom: "#0a0618", sun: "#b8c8ff", sunSize: 0.02, elevation: 18, azimuth: 120, clouds: 0, stars: 1, physical: false },
      fog: { color: "#100a26", thick: 0 },
      light: { hemiSky: "#c8d4ff", hemiGround: "#3a3050", sun: "#e8f0ff", strength: 1.1 },
      grade: "cinematic",
      warmth: -0.2,
      saturation: 1.1,
      bloom: 0.45,
      ground: { pattern: "moon", color: "#8a86a0", detail: "#5e5a72" },
      alt: { pattern: "rock", color: "#6a667e", detail: "#4a4660" },
      bed: { color: "#4a4660", detail: "#363248", rail: "#9fe8ff", sleeper: "#2a2638" },
      platform: { top: "#b8b4cc", side: "#5a566e", stone: "#8a86a0", stoneSide: "#4a4660" },
      water: { color: "#3a3650", detail: "#2a2640", pattern: "moon", glow: 0 },
      road: { asphalt: "#55506e", detail: "#45405c", line: "#9fe8ff", curbA: "#7a5cff", curbB: "#d8e0ff", wallA: "#5f7aff", wallB: "#d8e0ff" },
    },
    weatherColors: { sparks: ["#9fe8ff", "#c8a8ff"], dust: ["#a8a4c0", "#7a7690"] },
    runner: {
      trainFront: "kenney-space/monorail-train-front",
      trainMiddle: ["kenney-space/monorail-train-passenger", "kenney-space/monorail-train-cargo"],
      trainTail: "kenney-space/monorail-train-end",
      low: "kenney-space/barrels",
      lowHeight: 1.0,
      buildings: ["kenney-space/hangar-round-a", "kenney-space/hangar-large-a", "kenney-space/rock-crystals-large-a", "kenney-space/satellite-dish-large", "kenney-space/hangar-small-a"],
      buildingHeight: 7,
      buildingScale: 1,
      setback: 11,
      props: ["kenney-space/rock-crystals", "kenney-space/machine-generator", "kenney-space/satellite-dish"],
      propHeight: 1.4,
      propScale: 1,
      skyline: ["kenney-space/meteor-detailed", "kenney-space/rock-large-a"],
      skylineHeight: 24,
      skylineScale: 1,
      skylineTint: "#8a86a0",
      style: "rails",
      chaser: "kenney-mini-characters/character-alien",
      chaserTint: "#b8ffb0",
      skins: ["kenney-mini-characters/character-robot", "quaternius-characters/soldier-female", "quaternius-robot/robot", "quaternius-characters/suit-male", "kenney-mini-characters/character-alien", "quaternius-characters/ninja-male", "quaternius-characters/knight-golden-female"],
    },
    kart: {
      trees: set(["kenney-space/rock-crystals-large-a", "kenney-space/rock-crystals-large-b", "kenney-space/meteor-detailed"], 5, 90, 15, 80, "#c8c0ff"),
      bushes: set(["kenney-space/rock", "kenney-space/rocks-small-b"], 1.2, 60, 12, 40),
      rocks: set(["kenney-space/hangar-round-a", "kenney-space/satellite-dish-large", "kenney-space/rocket-base-a"], 12, 18, 30, 100),
      stands: "kenney-space/hangar-large-a",
      tents: ["kenney-space/structure-closed", "kenney-space/machine-generator-large"],
      flags: ["kenney-racing/flag-checkers", "kenney-racing/flag-green", "kenney-racing/flag-red"],
      billboards: ["kenney-racing/billboard", "kenney-racing/billboard-low"],
      gantry: "kenney-racing/overhead-lights",
      karts: ["kenney-car/race-future", "kenney-car/race-future", "kenney-car/race-future", "kenney-car/race-future", "kenney-car/race-future"],
    },
    platformer: {
      decor: ["kenney-space/rock-crystals", "kenney-space/satellite-dish", "kenney-space/machine-generator", "kenney-space/barrels", "kenney-space/rocks-small-b"],
      backdrop: ["kenney-space/meteor-detailed", "kenney-space/rock-crystals-large-a", "kenney-space/hangar-round-a"],
      backdropHeight: 18,
      enemy: { ...SLIME, tint: "#7affd8" },
    },
  },
  underwater: {
    id: "underwater",
    biome: { kind: "underwater", density: 1, coral: ["#ff6f91", "#ff9a5c", "#ffd166", "#c77dff", "#4cc9f0"], kelp: "#3f9b4f", rock: "#4d6b78" },
    look: {
      sky: { top: "#0c5878", horizon: "#2aa6b8", bottom: "#08324a", sun: "#bff6ff", sunSize: 0.12, elevation: 70, azimuth: 160, clouds: 0, stars: 0, physical: false },
      fog: { color: "#1a7f95", thick: 0.55 },
      light: { hemiSky: "#bff6ff", hemiGround: "#1a4a5a", sun: "#d8fbff", strength: 1 },
      grade: "cinematic",
      warmth: -0.15,
      saturation: 1.12,
      bloom: 0.55,
      ground: { pattern: "seabed", color: "#d8c79a", detail: "#b8a77a", glow: "#8ff6ff", glowIntensity: 0.35 },
      alt: { pattern: "sand", color: "#e6d6a8", detail: "#c8b888" },
      bed: { color: "#c8b888", detail: "#a8986a", rail: "#a8d8d8", sleeper: "#5a4a3a" },
      platform: { top: "#e6d6a8", side: "#3a8a8a", stone: "#7ab8b8", stoneSide: "#3a7a7a" },
      water: { color: "#b8a77a", detail: "#9a8a60", pattern: "seabed", glow: 0.3, glowColor: "#8ff6ff" },
      road: { asphalt: "#3a6a74", detail: "#2e5a62", line: "#e6f8ff", curbA: "#ff7a9a", curbB: "#e6f8ff", wallA: "#1fb5c9", wallB: "#ffd24a" },
    },
    weatherColors: { bubbles: ["#dff8ff", "#9be7ff"] },
    runner: {
      trainFront: "kenney-train/train-tram-round",
      trainMiddle: ["kenney-train/train-tram-round"],
      trainTail: "kenney-train/train-tram-round",
      trainTint: "#ffe08a",
      low: "kenney-pirate/barrel",
      lowHeight: 1.0,
      buildings: ["kenney-nature/rock-tall-a", "kenney-pirate/rocks-b", "kenney-nature/rock-tall-c", "kenney-pirate/ship-wreck"],
      buildingHeight: 9,
      buildingScale: 1,
      buildingTint: "#5ab0b8",
      setback: 11,
      props: ["kenney-nature/plant-bush-large", "kenney-nature/plant-bush-detailed", "kenney-pirate/chest"],
      propHeight: 1.6,
      propScale: 1,
      propTint: "#ff8aa8",
      skyline: ["kenney-nature/cliff-large-rock", "kenney-pirate/rocks-a"],
      skylineHeight: 28,
      skylineScale: 1,
      skylineTint: "#2a7a8a",
      style: "rails",
      chaser: "kenney-cube-pets/animal-fish",
      chaserTint: "#9ab0c0",
      skins: ["kenney-cube-pets/animal-axolotl", "kenney-cube-pets/animal-crab", "kenney-cube-pets/animal-fish", "quaternius-characters/pirate-female", "kenney-cube-pets/animal-penguin", "quaternius-characters/casual3-male", "quaternius-characters/pirate-male"],
    },
    kart: {
      trees: set(["kenney-nature/plant-bush-large", "kenney-nature/plant-bush-detailed", "kenney-nature/plant-bush-large-triangle"], 4, 130, 14, 80, "#ff7a9a"),
      bushes: set(["kenney-nature/grass-large", "kenney-nature/plant-flat-tall"], 2.4, 90, 12, 40, "#3fd8a8"),
      rocks: set(["kenney-nature/rock-tall-a", "kenney-pirate/rocks-b", "kenney-pirate/ship-wreck"], 12, 26, 30, 110, "#5ab0b8"),
      ...RACING,
      karts: KARTS,
    },
    platformer: {
      decor: ["kenney-nature/plant-bush-large", "kenney-nature/plant-bush-detailed", "kenney-pirate/chest", "kenney-platformer/rocks", "kenney-nature/grass-large"],
      decorTint: "#ff8aa8",
      backdrop: ["kenney-nature/rock-tall-a", "kenney-pirate/rocks-b", "kenney-pirate/ship-wreck"],
      backdropTint: "#4aa0aa",
      backdropHeight: 20,
      enemy: { ...SLIME, tint: "#ff8ad8" },
    },
  },
  autumn: {
    id: "autumn",
    look: {
      sky: { top: "#4a8ed0", horizon: "#ffe0b0", bottom: "#c8a070", sun: "#ffd9a0", sunSize: 0.035, elevation: 22, azimuth: 230, clouds: 0.45, stars: 0, physical: true },
      fog: { color: "#f2d6b0", thick: 0.1 },
      light: { hemiSky: "#fff0d8", hemiGround: "#8a5a2a", sun: "#ffdcae", strength: 1 },
      grade: "golden",
      warmth: 0.3,
      saturation: 1.12,
      bloom: 0.3,
      ground: { pattern: "leaves", color: "#8a7a3a", detail: "#d9672a", glow: "#f2b33d" },
      alt: { pattern: "sand", color: "#9a7a5a", detail: "#7a5a3a" },
      bed: { color: "#7a6048", detail: "#5a4434", rail: "#c9c0b6", sleeper: "#5a3a24" },
      platform: { top: "#d08a3a", side: "#8a5a32", stone: "#b8a08a", stoneSide: "#806a58" },
      water: { color: "#3a7aa8", detail: "#2e6690", pattern: "water", glow: 0 },
      road: { asphalt: "#4e4a48", detail: "#3e3a38", line: "#fff0d8", curbA: "#d9542a", curbB: "#fff0d8", wallA: "#8a3a1a", wallB: "#f2b33d" },
    },
    weatherColors: { leaves: ["#e0702a", "#c9361f", "#f2b33d"] },
    runner: {
      trainFront: "kenney-train/train-tram-classic",
      trainMiddle: ["kenney-train/train-carriage-wood", "kenney-train/train-carriage-box"],
      trainTail: "kenney-train/train-carriage-wood",
      low: "kenney-graveyard/hay-bale",
      lowHeight: 1.05,
      buildings: ["kenney-nature/tree-oak-fall", "kenney-nature/tree-default-fall", "kenney-nature/tree-detailed-fall", "kenney-nature/tree-fat-fall", "kenney-city-suburban/building-type-c"],
      buildingHeight: 10,
      buildingScale: 1,
      setback: 10,
      props: ["kenney-graveyard/pumpkin", "kenney-graveyard/hay-bale-bundled", "kenney-nature/stump-old"],
      propHeight: 0.9,
      propScale: 1,
      skyline: ["kenney-nature/tree-tall-fall", "kenney-nature/tree-cone-fall"],
      skylineHeight: 20,
      skylineScale: 1,
      style: "rails",
      chaser: "quaternius-characters/worker-male",
      chaserTint: "#e8c89a",
      skins: ["quaternius-characters/casual-female", "kenney-cube-pets/animal-squirrel", "kenney-cube-pets/animal-fox", "quaternius-characters/casual2-male", "quaternius-characters/witch", "kenney-cube-pets/animal-deer", "quaternius-characters/wizard"],
    },
    kart: {
      trees: set(["kenney-nature/tree-oak-fall", "kenney-nature/tree-default-fall", "kenney-nature/tree-detailed-fall", "kenney-nature/tree-cone-fall"], 9, 130, 16, 90),
      bushes: set(["kenney-graveyard/pumpkin", "kenney-graveyard/hay-bale"], 1.1, 60, 12, 34),
      rocks: set(["kenney-nature/tree-tall-fall", "kenney-nature/stump-old"], 12, 30, 24, 100),
      ...RACING,
      karts: KARTS,
    },
    platformer: {
      decor: ["kenney-nature/tree-oak-fall", "kenney-nature/tree-cone-fall", "kenney-graveyard/pumpkin", "kenney-nature/mushroom-tan-group", "kenney-graveyard/hay-bale"],
      backdrop: ["kenney-nature/tree-tall-fall", "kenney-nature/tree-detailed-fall", "kenney-nature/cliff-large-rock"],
      backdropTint: "#ffe0c0",
      backdropHeight: 18,
      enemy: { ...SLIME, tint: "#ffb04a" },
    },
  },
  haunted: {
    id: "haunted",
    fixedTime: "night",
    look: {
      sky: { top: "#0a0a1e", horizon: "#3a2a5a", bottom: "#14101e", sun: "#c8d8ff", sunSize: 0.025, elevation: 40, azimuth: 140, clouds: 0.3, stars: 0.6, physical: false },
      fog: { color: "#1e1a32", thick: 0.4 },
      light: { hemiSky: "#b8c0ff", hemiGround: "#2a2a3a", sun: "#c8d4ff", strength: 1 },
      grade: "moonlit",
      warmth: -0.2,
      saturation: 0.95,
      bloom: 0.6,
      ground: { pattern: "grass", color: "#2e3a2a", detail: "#1e281c" },
      alt: { pattern: "rock", color: "#4a4a52", detail: "#2e2e36" },
      bed: { color: "#3a3640", detail: "#2a2630", rail: "#9a9aa8", sleeper: "#2a1e18" },
      platform: { top: "#6a7e58", side: "#584a52", stone: "#8a8a94", stoneSide: "#5e5e68" },
      water: { color: "#1e3a3a", detail: "#162c2c", pattern: "water", glow: 0 },
      road: { asphalt: "#46444e", detail: "#38363f", line: "#9dff5a", curbA: "#7b4dff", curbB: "#2a2830", wallA: "#4a3a6a", wallB: "#9dff5a" },
    },
    weatherColors: { fireflies: ["#9dff5a", "#d8ff8a"], ash: ["#8a8590", "#5a5560"] },
    runner: {
      trainFront: "kenney-train/train-locomotive-c",
      trainMiddle: ["kenney-train/train-carriage-box"],
      trainTail: "kenney-train/train-carriage-box",
      trainTint: "#8a8098",
      low: "kenney-graveyard/coffin",
      lowHeight: 1.0,
      buildings: ["kenney-graveyard/crypt-large", "kenney-graveyard/pine-crooked", "kenney-graveyard/crypt-small", "kenney-graveyard/pine"],
      buildingHeight: 9,
      buildingScale: 1,
      buildingTint: "#9a94b0",
      setback: 10,
      props: ["kenney-graveyard/gravestone-cross", "kenney-graveyard/gravestone-round", "kenney-graveyard/pumpkin-carved", "kenney-graveyard/lightpost-single"],
      propHeight: 1.3,
      propScale: 1,
      skyline: ["kenney-graveyard/pine-fall-crooked", "kenney-graveyard/pine-crooked"],
      skylineHeight: 22,
      skylineScale: 1,
      skylineTint: "#3a3448",
      style: "rails",
      chaser: "kenney-graveyard/character-ghost",
      chaserTint: "#d8e8ff",
      skins: ["quaternius-characters/witch", "kenney-graveyard/character-vampire", "kenney-graveyard/character-skeleton", "kenney-mini-characters/character-zombie", "quaternius-characters/wizard", "kenney-graveyard/character-keeper", "quaternius-characters/ninja-male"],
    },
    kart: {
      trees: set(["kenney-graveyard/pine-crooked", "kenney-graveyard/pine", "kenney-graveyard/pine-fall-crooked"], 10, 120, 16, 90, "#8a849a"),
      bushes: set(["kenney-graveyard/gravestone-cross", "kenney-graveyard/gravestone-round", "kenney-graveyard/pumpkin-carved"], 1.4, 70, 12, 34),
      rocks: set(["kenney-graveyard/crypt-large", "kenney-graveyard/crypt-small"], 8, 18, 24, 90, "#9a94b0"),
      ...RACING,
      karts: KARTS,
    },
    platformer: {
      decor: ["kenney-graveyard/gravestone-cross", "kenney-graveyard/gravestone-round", "kenney-graveyard/pumpkin-carved", "kenney-graveyard/lantern-candle", "kenney-graveyard/pine-crooked"],
      backdrop: ["kenney-graveyard/crypt-large", "kenney-graveyard/pine-crooked", "kenney-graveyard/pine-fall-crooked"],
      backdropTint: "#7a7490",
      backdropHeight: 18,
      enemy: { model: "quaternius-monsters/skeleton", tint: "#e8e4ff", walk: "Skeleton_Running", die: "Skeleton_Death", height: 1.7 },
    },
  },
};

export function kitModelIds(kit: EnvironmentKit): string[] {
  const r = kit.runner;
  const k = kit.kart;
  const p = kit.platformer;
  return [
    ...new Set([
      r.trainFront,
      ...r.trainMiddle,
      r.trainTail,
      r.low,
      ...r.buildings,
      ...r.props,
      ...r.skyline,
      r.chaser,
      ...r.skins,
      ...k.trees.models,
      ...k.bushes.models,
      ...k.rocks.models,
      k.stands,
      ...k.tents,
      ...k.flags,
      ...k.billboards,
      k.gantry,
      ...k.karts,
      ...p.decor,
      ...p.backdrop,
      p.enemy.model,
    ]),
  ];
}
