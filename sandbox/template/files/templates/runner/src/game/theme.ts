import type { Pattern } from "../kit";

/**
 * Everything that makes this runner look and sound like ITS world: names,
 * colors, light, models, scenery, music. Re-theming the game is mostly
 * editing this file. Model ids come from the asset library (search_assets);
 * write them as full string literals so the publish build includes them.
 */

export type Skin = {
  id: string;
  name: string;
  /** Asset library model (rigged characters with run/jump/roll clips work best). */
  model: string;
  /** Coins to unlock; 0 = owned from the start. */
  price: number;
  /** Optional color multiplied into the model's materials. */
  tint?: string;
};

export type MusicSection = { bars: number; pattern: Pattern };

export const THEME = {
  /** Used for the save slot; change it when the game becomes a different game. */
  id: "rail-rush",
  title: "Rail Rush",
  tagline: "Dodge the trains. Grab the coins. Don't get caught.",
  /** Names used in the UI. */
  words: { coin: "Coins", chaser: "the Guard", board: "Hoverboard", run: "Run", score: "Score" },

  ui: {
    font: '"Arial Black", "Avenir Next", "Trebuchet MS", system-ui, sans-serif',
    bodyFont: '"Avenir Next", "Trebuchet MS", system-ui, sans-serif',
    text: "#ffffff",
    /** Buttons, highlights. */
    accent: "#ffcf33",
    accentText: "#2a1600",
    /** Secondary buttons and panels. */
    panel: "rgba(18, 34, 64, 0.82)",
    panelEdge: "rgba(255, 255, 255, 0.16)",
    coin: "#ffd23f",
    danger: "#ff4d5e",
    good: "#4dff9a",
    /** Title logo gradient. */
    logo: ["#fff6c9", "#ffcf33", "#ff8a1f"] as [string, string, string],
    logoStroke: "#3a1d00",
  },

  sky: {
    top: "#3f8ee8",
    horizon: "#bfe3ff",
    bottom: "#e9d6b8",
    sun: "#fff1c4",
    /** Direction the sun shines from (also the key light). */
    sunDirection: [0.45, 0.6, -0.65] as [number, number, number],
    sunSize: 0.035,
    /** Soft clouds drawn in the sky dome (0 = clear). */
    clouds: 0.55,
  },
  fog: { color: "#c9e4f7", near: 45, far: 165 },
  light: {
    hemiSky: "#dff1ff",
    hemiGround: "#8a7a63",
    hemi: 1.35,
    sun: "#fff0d6",
    sunIntensity: 2.4,
    exposure: 1.05,
  },
  /** Color grading after tone mapping. */
  grade: {
    saturation: 1.14,
    contrast: 1.08,
    /** -1 cool .. 1 warm */
    warmth: 0.12,
    vignette: 0.32,
    /** Bloom is skipped on phones for frame rate unless forced. */
    bloom: { strength: 0.35, radius: 0.5, threshold: 0.82, onPhones: false },
  },

  track: {
    /** "rails": gravel bed with rails and sleepers. "road": asphalt with lane paint. */
    style: "rails" as "rails" | "road",
    ground: "#8f8271",
    groundDetail: "#6f6353",
    rail: "#c9ced6",
    sleeper: "#6b4a33",
    /** Sidewalk strips beside the track. */
    side: "#b9b2a6",
    sideEdge: "#e8e1d4",
    /** Overhead barrier stripes (roll under) and ramp color. */
    stripeA: "#ffd23f",
    stripeB: "#2b2b2b",
    ramp: "#d2c2a4",
  },

  player: {
    model: "quaternius-characters/casual-female",
    height: 1.75,
  },
  skins: [
    { id: "jade", name: "Jade", model: "quaternius-characters/casual-female", price: 0 },
    { id: "milo", name: "Milo", model: "quaternius-characters/casual2-male", price: 250 },
    { id: "kai", name: "Kai", model: "quaternius-characters/ninja-male", price: 600 },
    { id: "rosa", name: "Rosa", model: "quaternius-characters/worker-female", price: 900 },
    { id: "sir-dash", name: "Sir Dash", model: "quaternius-characters/knight-male", price: 1500 },
    { id: "zara", name: "Zara", model: "quaternius-characters/pirate-female", price: 2200 },
    { id: "merlin", name: "Merlin", model: "quaternius-characters/wizard", price: 3000 },
  ] satisfies Skin[] as Skin[],

  chaser: {
    model: "quaternius-characters/worker-male",
    height: 1.9,
    tint: "#ffffff",
  },

  obstacles: {
    /** Train cars: first is the front car facing the player, then middles, last is the tail. */
    trainFront: "kenney-train/train-electric-subway-a",
    trainMiddle: ["kenney-train/train-electric-subway-b"],
    trainTail: "kenney-train/train-electric-subway-c",
    /** Oncoming trains (they move toward the player). */
    movingFront: "kenney-train/train-electric-subway-a",
    trainWidth: 2.05,
    /** Low barrier: jump over it. */
    low: "kenney-city-roads/construction-barrier",
    lowHeight: 1.05,
  },

  scenery: {
    /** Buildings lining both sides of the track. */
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
    /** World units per model unit for buildings. */
    buildingScale: 7.5,
    /** Distance from the track center to the building fronts. */
    setback: 8.5,
    /** Street furniture on the sidewalks (spaced along the track). */
    props: ["kenney-city-roads/light-curved", "kenney-city-roads/construction-cone", "kenney-city-roads/dumpster"],
    propScale: 4.2,
    /** Far skyline: low-detail blocks fading into the fog. */
    skyline: ["kenney-city-commercial/low-detail-building-a", "kenney-city-commercial/low-detail-building-c", "kenney-city-commercial/low-detail-building-h", "kenney-city-commercial/low-detail-building-wide-a"],
    skylineScale: 14,
  },

  coin: {
    model: "kenney-platformer/coin-gold",
    size: 0.75,
    /** Glow added to the coin's own colors. */
    emissive: "#ffb300",
    emissiveIntensity: 0.35,
  },

  powerups: {
    magnet: { label: "Magnet", color: "#ff4d5e" },
    jetpack: { label: "Jetpack", color: "#4dc3ff" },
    multiplier: { label: "2x Score", color: "#b86bff" },
  },

  board: { color: "#ff6b3d", glow: "#ffd23f" },

  particles: { coin: "#ffe07a", dust: "#d8cbb5", spark: "#ffd23f", jet: "#ffb347" },

  /** Music: sections play in order and loop (16 steps per bar; bass/lead are MIDI notes, 0 = rest). */
  music: {
    bpm: 128,
    volume: 0.42,
    sections: [
      {
        bars: 4,
        pattern: {
          kick: "x...x...x...x...",
          hat: "..x...x...x...x.",
          bass: [36, 0, 36, 0, 36, 0, 39, 0, 41, 0, 41, 0, 39, 0, 34, 0],
        },
      },
      {
        bars: 8,
        pattern: {
          kick: "x...x...x...x...",
          snare: "....x.......x...",
          hat: "x.x.x.x.x.x.x.x.",
          bass: [36, 0, 48, 0, 36, 0, 39, 0, 41, 0, 53, 0, 39, 0, 34, 0],
          lead: [72, 0, 75, 0, 79, 0, 0, 77, 75, 0, 72, 0, 70, 0, 72, 0],
        },
      },
      {
        bars: 4,
        pattern: {
          kick: "x..xx...x..xx...",
          snare: "....x.......x..x",
          hat: "xxx.xxx.xxx.xxx.",
          bass: [32, 0, 44, 0, 32, 0, 34, 0, 36, 0, 48, 0, 39, 0, 41, 0],
          lead: [79, 0, 77, 0, 75, 0, 72, 0, 75, 0, 77, 0, 79, 0, 84, 0],
        },
      },
    ] satisfies MusicSection[] as MusicSection[],
  },
};

/** Every model the game uses (preloaded behind the title screen). */
export function themeModels(): string[] {
  const o = THEME.obstacles;
  const s = THEME.scenery;
  return [
    ...new Set([
      THEME.player.model,
      ...THEME.skins.map((k) => k.model),
      THEME.chaser.model,
      o.trainFront,
      ...o.trainMiddle,
      o.trainTail,
      o.movingFront,
      o.low,
      ...s.buildings,
      ...s.props,
      ...s.skyline,
      THEME.coin.model,
    ]),
  ];
}
