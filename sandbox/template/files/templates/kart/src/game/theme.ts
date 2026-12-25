import type { Theme } from "./theme-types";

export type { MusicSection, Racer, ScenerySet, Theme } from "./theme-types";

export const THEME: Theme = {
  id: "turbo-cup",
  title: "Turbo Cup",
  tagline: "Drift the corners. Hit the boost pads. Take the cup.",
  words: { lap: "Lap", boost: "Boost", drift: "Drift", finish: "Finish", race: "Race" },

  ui: {
    theme: "arcade",
    overrides: { accent: "#ffcf2e", onAccent: "#2a1606", panel: "linear-gradient(180deg, rgba(18,40,92,.94), rgba(10,20,52,.94))", stroke: "4px #0e1838" },
    logo: ["#fff6c9", "#ffcf2e", "#ff7a1a"],
    logoStroke: "#0e1838",
    good: "#4dff9a",
    danger: "#ff4d5e",
    position: ["#ffd23f", "#d8e2f0", "#ff9a52", "#ffffff"],
  },

  sky: { mode: "physical" as "physical" | "gradient", elevation: 30, azimuth: 205, turbidity: 3.2, rayleigh: 1.6, clouds: 0.42, brightness: 0.55, envIntensity: 0.35, top: "#3f8ee8", horizon: "#bfe3ff", bottom: "#9fc27a", sun: "#fff1c4", sunSize: 0.03, cloudColor: "#ffffff", stars: 0 },
  fog: { color: "#bcdcf2", near: 140, far: 460 },
  light: { hemiSky: "#dcecff", hemiGround: "#5a6a3a", hemi: 0.75, sun: "#fff0d2", sunIntensity: 2.3 },
  grade: "vivid",
  gradeTweaks: { exposure: 0.92, warmth: 0.12, contrast: 1.12 },
  bloom: { strength: 0.35, radius: 0.45, threshold: 0.9 },
  vignette: 0.28,

  weather: { kind: "none" as "none" | "snow" | "rain" | "embers" | "ash" | "leaves" | "petals" | "sparks" | "bubbles" | "dust" | "fireflies", density: 0, colors: ["#ffffff"] },
  ground: { pattern: "grass" as "plain" | "water" | "grass" | "snow" | "sand" | "dunes" | "rock" | "cracks" | "lava" | "grid" | "seabed" | "moon" | "leaves" | "tiles" | "jungle", color: "#5fae3e", detail: "#4b9531" },
  runoff: { pattern: "sand" as "plain" | "water" | "grass" | "snow" | "sand" | "dunes" | "rock" | "cracks" | "lava" | "grid" | "seabed" | "moon" | "leaves" | "tiles" | "jungle", color: "#e3cf9a", detail: "#cdb57c" },

  track: {
    asphalt: "#4a4d55",
    asphaltDetail: "#3a3c43",
    line: "#f4f4f0",
    curbA: "#e8333b",
    curbB: "#f7f7f2",
    wallA: "#1f4fbf",
    wallB: "#f4f4f0",
    startA: "#111111",
    startB: "#f7f7f7",
    pad: "#29d3ff",
    padGlow: "#7ff2ff",
  },

  player: { id: "you", name: "You", model: "kenney-car/kart-oobi", color: "#ffcf2e" },
  rivals: [
    { id: "dash", name: "Dash", model: "kenney-car/kart-oodi", color: "#ff5a5a" },
    { id: "pip", name: "Pip", model: "kenney-car/kart-ooli", color: "#5ad1ff" },
    { id: "zip", name: "Zip", model: "kenney-car/kart-oopi", color: "#b78cff" },
    { id: "bolt", name: "Bolt", model: "kenney-car/kart-oozi", color: "#7dff7a" },
    { id: "rex", name: "Rex", model: "kenney-car/kart-oodi", tint: "#ffb070", color: "#ffb070" },
    { id: "nova", name: "Nova", model: "kenney-car/kart-ooli", tint: "#ff9ad8", color: "#ff9ad8" },
  ],
  kartHeight: 1.25,
  colorStrength: 0.5,
  modelYaw: 0,

  scenery: {
    trees: { models: ["kenney-platformer/tree", "kenney-nature/tree-oak", "kenney-nature/tree-cone", "kenney-nature/tree-detailed"], tint: "#6fcf5a", height: 9, count: 120, minDistance: 16, maxDistance: 90 },
    bushes: { models: ["kenney-nature/plant-bush-large", "kenney-nature/plant-bush-detailed"], tint: "#7ad35c", height: 1.8, count: 80, minDistance: 13, maxDistance: 40 },
    rocks: { models: ["kenney-nature/rock-large-a", "kenney-nature/rock-tall-b"], height: 2.4, count: 24, minDistance: 14, maxDistance: 70 },
    stands: "kenney-racing/grand-stand-covered",
    standScale: 9,
    tents: ["kenney-racing/tent-long", "kenney-racing/tent"],
    tentScale: 6,
    flags: ["kenney-racing/flag-checkers", "kenney-racing/flag-red", "kenney-racing/flag-green"],
    flagScale: 4,
    billboards: ["kenney-racing/billboard", "kenney-racing/billboard-low"],
    billboardScale: 7,
    gantry: "kenney-racing/overhead-lights",
    gantryScale: 16,
  },

  particles: { drift: ["#7fd6ff", "#ff9a2e", "#d77bff"], dust: "#cdbb8f", boost: "#ffb347", spark: "#ffe07a", confetti: "#ffd23f" },

  biome: { kind: "none", density: 1, colors: {} },

  music: {
    bpm: 136,
    volume: 0.36,
    sections: [
      {
        bars: 4,
        pattern: {
          kick: "x...x...x...x...",
          hat: "..x...x...x...x.",
          bass: [38, 0, 38, 0, 50, 0, 38, 0, 41, 0, 41, 0, 53, 0, 43, 0],
        },
      },
      {
        bars: 8,
        pattern: {
          kick: "x...x...x...x...",
          snare: "....x.......x...",
          hat: "x.x.x.x.x.x.x.x.",
          bass: [38, 0, 50, 0, 38, 0, 50, 0, 41, 0, 53, 0, 43, 0, 55, 0],
          lead: [74, 0, 77, 0, 81, 0, 79, 0, 77, 0, 74, 0, 72, 0, 74, 0],
        },
      },
      {
        bars: 4,
        pattern: {
          kick: "x..xx...x..xx...",
          snare: "....x.......x.xx",
          hat: "xxxxxxxxxxxxxxxx",
          bass: [36, 0, 48, 0, 36, 0, 48, 0, 43, 0, 55, 0, 45, 0, 57, 0],
          lead: [81, 0, 79, 0, 77, 0, 79, 0, 81, 0, 84, 0, 86, 0, 84, 0],
        },
      },
    ],
  },
  hook: {},
};
