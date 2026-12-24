import type { Grade, GRADES, Pattern, UI_THEMES, UiTheme } from "../kit";

export type Skin = { id: string; name: string; model: string; tint?: string; stars: number };

export type ClipNames = { idle: string; walk: string; run: string; jump: string; fall: string; land: string; die: string; cheer: string };

export type LevelLook = {
  sky: { elevation: number; azimuth: number; turbidity: number; rayleigh: number; clouds: number; brightness: number; envIntensity: number };
  fog: { color: string; near: number; far: number };
  light: { hemiSky: string; hemiGround: string; hemi: number; sun: string; sunIntensity: number };
  grade: keyof typeof GRADES | Grade;
  gradeTweaks: Grade;
  top: string;
  side: string;
  stone: string;
  stoneSide: string;
  water: string;
  decor: string[];
  decorTint?: string;
  decorHeight: number;
};

export type MusicSection = { bars: number; pattern: Pattern };

export const THEME = {
  id: "pip-peaks",
  title: "Pip's Peaks",
  tagline: "Run, jump and stomp your way to the summit.",
  words: { coin: "Coins", star: "Stars", heart: "Hearts", goal: "Goal", level: "World" },

  ui: {
    theme: "candy" as keyof typeof UI_THEMES,
    overrides: { accent: "#ff7a3d", panel: "linear-gradient(180deg, #fffaf2, #ffe9d2)", color: "#4a2a1a", muted: "rgba(74,42,26,.7)", border: "3px solid #ffffff" } as Partial<UiTheme>,
    hud: "#ffffff",
    hudShadow: "0 3px 0 rgba(60,30,10,.45)",
    logo: ["#fff7c2", "#ffb52e", "#ff6a2e"] as [string, string, string],
    logoStroke: "#5a2a10",
    star: "#ffd23f",
    heart: "#ff4d6d",
  },

  player: {
    height: 1.7,
    clips: { idle: "idle", walk: "walk", run: "sprint", jump: "jump", fall: "fall", land: "crouch", die: "die", cheer: "emote-yes" } as ClipNames,
  },
  skins: [
    { id: "pip", name: "Pip", model: "kenney-platformer/character-oopi", stars: 0 },
    { id: "bo", name: "Bo", model: "kenney-platformer/character-oobi", stars: 3 },
    { id: "lu", name: "Lu", model: "kenney-platformer/character-ooli", stars: 5 },
    { id: "zed", name: "Zed", model: "kenney-platformer/character-oozi", stars: 7 },
    { id: "dot", name: "Dot", model: "kenney-platformer/character-oodi", stars: 9 },
  ] satisfies Skin[] as Skin[],

  enemy: { model: "quaternius-monsters/slime", height: 1.0, tint: "#9cff6a", walk: "Slime_Walk", die: "Slime_Death" },

  pickups: {
    coin: "kenney-platformer/coin-gold",
    coinSize: 0.75,
    star: "kenney-platformer/star",
    starSize: 1.0,
    heart: "kenney-platformer/heart",
    checkpoint: "kenney-platformer/flag",
    checkpointHeight: 2.2,
    goal: "kenney-platformer/chest",
    goalHeight: 1.3,
    spring: "kenney-platformer/spring",
    springHeight: 0.75,
    hazard: "kenney-platformer/trap-spikes-large",
    hazardSize: 1.2,
  },

  mover: { top: "#ffd25a", side: "#c2702b", stripe: "#5a3410" },

  looks: [
    {
      sky: { elevation: 38, azimuth: 160, turbidity: 2.5, rayleigh: 1.2, clouds: 0.5, brightness: 0.55, envIntensity: 0.35 },
      fog: { color: "#bfe3ff", near: 45, far: 160 },
      light: { hemiSky: "#e6f4ff", hemiGround: "#6d8a4a", hemi: 0.8, sun: "#fff2d6", sunIntensity: 2.4 },
      grade: "vivid",
      gradeTweaks: { exposure: 0.95, warmth: 0.15 },
      top: "#6fd04a",
      side: "#b97a45",
      stone: "#c9c2b6",
      stoneSide: "#8f877c",
      water: "#3fb7e8",
      decor: ["kenney-platformer/tree", "kenney-platformer/flowers-tall", "kenney-platformer/mushrooms", "kenney-platformer/grass", "kenney-platformer/rocks", "kenney-platformer/fence-straight"],
      decorHeight: 1,
    },
    {
      sky: { elevation: 12, azimuth: 250, turbidity: 6, rayleigh: 2.6, clouds: 0.35, brightness: 0.6, envIntensity: 0.3 },
      fog: { color: "#f2c39a", near: 40, far: 150 },
      light: { hemiSky: "#ffe3c4", hemiGround: "#7a4a2a", hemi: 0.8, sun: "#ffc98f", sunIntensity: 2.6 },
      grade: "golden",
      gradeTweaks: { exposure: 0.95 },
      top: "#e8b25a",
      side: "#b4562e",
      stone: "#d08a5a",
      stoneSide: "#92482a",
      water: "#4a9ad8",
      decor: ["kenney-platformer/rocks", "kenney-platformer/plant", "kenney-platformer/barrel", "kenney-platformer/crate", "kenney-platformer/sign"],
      decorHeight: 1,
    },
    {
      sky: { elevation: 22, azimuth: 120, turbidity: 2, rayleigh: 0.9, clouds: 0.6, brightness: 0.5, envIntensity: 0.35 },
      fog: { color: "#d8e8ff", near: 40, far: 150 },
      light: { hemiSky: "#eef6ff", hemiGround: "#6a7f99", hemi: 0.9, sun: "#ffffff", sunIntensity: 2.2 },
      grade: "dreamy",
      gradeTweaks: { exposure: 0.92, saturation: 1.05 },
      top: "#f4f8ff",
      side: "#7d8fb0",
      stone: "#b9d2ea",
      stoneSide: "#6f8bab",
      water: "#5fc0f0",
      decor: ["kenney-platformer/tree-pine-snow", "kenney-platformer/tree-snow", "kenney-platformer/tree-pine-snow-small", "kenney-platformer/rocks"],
      decorHeight: 1,
    },
  ] satisfies LevelLook[] as LevelLook[],

  particles: { dust: "#f3e2c4", coin: "#ffe07a", star: "#fff3a0", poof: "#c9ff9a", hit: "#ff6b6b", checkpoint: "#7fe0ff" },

  music: {
    bpm: 118,
    volume: 0.34,
    sections: [
      {
        bars: 4,
        pattern: {
          kick: "x.......x.......",
          hat: "..x...x...x...x.",
          bass: [48, 0, 0, 55, 0, 0, 52, 0, 53, 0, 0, 57, 0, 0, 55, 0],
          lead: [72, 0, 76, 0, 79, 0, 76, 0, 77, 0, 81, 0, 79, 0, 76, 0],
        },
      },
      {
        bars: 8,
        pattern: {
          kick: "x.......x.......",
          snare: "....x.......x...",
          hat: "x.x.x.x.x.x.x.x.",
          bass: [48, 0, 55, 0, 52, 0, 55, 0, 53, 0, 57, 0, 55, 0, 59, 0],
          lead: [84, 0, 83, 0, 79, 0, 76, 0, 77, 0, 79, 0, 81, 0, 79, 0],
        },
      },
    ] satisfies MusicSection[] as MusicSection[],
  },
};

export function themeModels(look: LevelLook | null = null): string[] {
  const p = THEME.pickups;
  return [
    ...new Set([
      ...THEME.skins.map((s) => s.model),
      THEME.enemy.model,
      p.coin,
      p.star,
      p.heart,
      p.checkpoint,
      p.goal,
      p.spring,
      p.hazard,
      ...(look ? look.decor : THEME.looks.flatMap((l) => l.decor)),
    ]),
  ];
}
