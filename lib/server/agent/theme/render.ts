import { clipAt } from "@/lib/text";

import { luminance, mix, rgba, scale } from "./color";
import { KITS, type EnvironmentKit, type EnvLook, type GroundLook } from "./kits";
import { MUSIC } from "./music";
import type { Environment, ThemeSpec, TimeOfDay, WeatherKind } from "./spec";

type Json = Record<string, unknown>;

export type ResolvedLook = EnvLook & { time: TimeOfDay; accent: string; primary: string };

const TIME_CYCLE: TimeOfDay[] = ["day", "dusk", "night", "dawn"];

export function effectiveTime(environment: Environment, time: TimeOfDay): TimeOfDay {
  const fixed = KITS[environment].fixedTime;
  if (!fixed) return time;
  if (environment === "lava") return time === "night" ? "night" : "dusk";
  return fixed;
}

export function resolveLook(spec: Pick<ThemeSpec, "environment" | "time" | "palette">, variant = 0): ResolvedLook {
  const kit = KITS[spec.environment];
  const base = kit.look;
  const time = effectiveTime(spec.environment, spec.time);
  const look: ResolvedLook = structuredClone({ ...base, time, accent: spec.palette.accent, primary: spec.palette.primary });
  const s = look.sky;
  const fixed = !!kit.fixedTime || spec.environment === "underwater";
  if (!fixed && time === "dusk") {
    s.top = mix(s.top, "#2e2a6b", 0.7);
    s.horizon = mix(s.horizon, "#ff8f5a", 0.72);
    s.bottom = mix(s.bottom, "#4a2e3e", 0.55);
    s.sun = "#ffb070";
    s.sunSize = 0.06;
    s.elevation = 5;
    s.clouds = Math.min(s.clouds, 0.35);
    s.physical = false;
    look.fog.color = mix(look.fog.color, "#d88a72", 0.58);
    look.light.hemiSky = mix(look.light.hemiSky, "#ffc8a8", 0.5);
    look.light.hemiGround = mix(look.light.hemiGround, "#4a2e3e", 0.4);
    look.light.sun = "#ffb27a";
    look.grade = spec.environment === "snow" ? "dreamy" : "golden";
    look.warmth = Math.max(look.warmth, 0.2);
    look.bloom = Math.max(look.bloom, 0.5);
  } else if (!fixed && time === "night") {
    s.top = mix(s.top, "#040714", 0.88);
    s.horizon = mix(s.horizon, "#1c2650", 0.8);
    s.bottom = mix(s.bottom, "#0a0e1a", 0.82);
    s.sun = "#d8e6ff";
    s.sunSize = 0.025;
    s.elevation = 40;
    s.clouds = Math.min(s.clouds, 0.15);
    s.stars = 0.9;
    s.physical = false;
    look.fog.color = mix(look.fog.color, "#141c3a", 0.8);
    look.light.hemiSky = mix(look.light.hemiSky, "#a8bcff", 0.55);
    look.light.hemiGround = mix(look.light.hemiGround, "#1a2030", 0.6);
    look.light.sun = "#c8d8ff";
    look.grade = "moonlit";
    look.warmth = Math.min(look.warmth, -0.2);
    look.bloom = Math.max(look.bloom, 0.6);
  } else if (!fixed && time === "dawn") {
    s.top = mix(s.top, "#6a86d8", 0.45);
    s.horizon = mix(s.horizon, "#ffb8a0", 0.55);
    s.sun = "#ffd0a0";
    s.elevation = 10;
    s.physical = false;
    look.fog.color = mix(look.fog.color, "#f0c8c0", 0.4);
    look.light.sun = "#ffd6b0";
    look.grade = "dreamy";
  } else if (spec.environment === "underwater" && time === "night") {
    s.top = mix(s.top, "#02101e", 0.6);
    s.horizon = mix(s.horizon, "#0a3a5a", 0.5);
    look.fog.color = mix(look.fog.color, "#06283a", 0.5);
  } else if (spec.environment === "lava" && time === "night") {
    s.top = mix(s.top, "#050205", 0.6);
    s.horizon = mix(s.horizon, "#8a1a0a", 0.4);
    s.stars = 0.4;
    look.fog.color = mix(look.fog.color, "#2a0a06", 0.4);
  }
  if (variant > 0) {
    const shift = variant * 0.12;
    s.horizon = mix(s.horizon, spec.palette.accent, shift);
    look.fog.color = mix(look.fog.color, spec.palette.accent, shift * 0.6);
    look.platform.top = mix(look.platform.top, spec.palette.primary, shift);
  }
  return look;
}

const GENERIC_HEROES = new Set(["hero", "runner", "racer", "driver", "player"]);
const PRICES = [0, 250, 600, 900, 1500, 2200, 3000];
const NAMES = ["Jade", "Milo", "Kai", "Rosa", "Dash", "Zara", "Merlin", "Pip", "Bo", "Lu", "Zed", "Dot"];

const RUNNER_HEROES: Record<string, string> = {
  fox: "kenney-cube-pets/animal-fox",
  cat: "kenney-cube-pets/animal-cat",
  kitten: "kenney-cube-pets/animal-cat",
  dog: "kenney-cube-pets/animal-dog",
  puppy: "kenney-cube-pets/animal-dog",
  penguin: "kenney-cube-pets/animal-penguin",
  panda: "kenney-cube-pets/animal-panda",
  bunny: "kenney-cube-pets/animal-bunny",
  rabbit: "kenney-cube-pets/animal-bunny",
  tiger: "kenney-cube-pets/animal-tiger",
  lion: "kenney-cube-pets/animal-lion",
  monkey: "kenney-cube-pets/animal-monkey",
  bear: "kenney-cube-pets/animal-polar",
  "polar bear": "kenney-cube-pets/animal-polar",
  yeti: "kenney-cube-pets/animal-yeti",
  dragon: "kenney-cube-pets/animal-dragon",
  unicorn: "kenney-cube-pets/animal-unicorn",
  chick: "kenney-cube-pets/animal-chick",
  chicken: "kenney-cube-pets/animal-chick",
  pig: "kenney-cube-pets/animal-pig",
  cow: "kenney-cube-pets/animal-cow",
  deer: "kenney-cube-pets/animal-deer",
  goat: "kenney-cube-pets/animal-goat",
  elephant: "kenney-cube-pets/animal-elephant",
  giraffe: "kenney-cube-pets/animal-giraffe",
  zebra: "kenney-cube-pets/animal-zebra",
  raccoon: "kenney-cube-pets/animal-raccoon",
  squirrel: "kenney-cube-pets/animal-squirrel",
  koala: "kenney-cube-pets/animal-koala",
  mouse: "kenney-cube-pets/animal-mouse",
  hamster: "kenney-cube-pets/animal-hamster",
  crab: "kenney-cube-pets/animal-crab",
  fish: "kenney-cube-pets/animal-fish",
  axolotl: "kenney-cube-pets/animal-axolotl",
  bee: "kenney-cube-pets/animal-bee",
  beaver: "kenney-cube-pets/animal-beaver",
  parrot: "kenney-cube-pets/animal-parrot",
  eagle: "kenney-cube-pets/animal-eagle",
  duck: "kenney-cube-pets/animal-mallard",
  ninja: "quaternius-characters/ninja-male",
  knight: "quaternius-characters/knight-male",
  pirate: "quaternius-characters/pirate-male",
  wizard: "quaternius-characters/wizard",
  witch: "quaternius-characters/witch",
  cowboy: "quaternius-characters/cowboy-male",
  viking: "quaternius-characters/viking-male",
  astronaut: "quaternius-characters/soldier-female",
  robot: "quaternius-robot/robot",
  zombie: "kenney-mini-characters/character-zombie",
  skeleton: "quaternius-monsters/skeleton",
  ghost: "kenney-graveyard/character-ghost",
  vampire: "kenney-graveyard/character-vampire",
  soldier: "quaternius-characters/soldier-male",
  chef: "quaternius-characters/chef-male",
  doctor: "quaternius-characters/doctor-female-young",
  elf: "quaternius-characters/elf",
  goblin: "quaternius-characters/goblin-male",
  alien: "kenney-mini-characters/character-alien",
  princess: "quaternius-characters/kimono-female",
  girl: "quaternius-characters/casual-female",
  woman: "quaternius-characters/casual-female",
  boy: "quaternius-characters/casual-male",
  man: "quaternius-characters/casual-male",
  kid: "quaternius-characters/casual2-male",
  explorer: "quaternius-characters/casual2-male",
  diver: "quaternius-characters/casual3-male",
  surfer: "quaternius-characters/casual2-female",
  skater: "quaternius-characters/casual2-female",
};

const PLATFORMER_FAMILIES = {
  kenney: {
    clips: { idle: "idle", walk: "walk", run: "sprint", jump: "jump", fall: "fall", land: "crouch", die: "die", cheer: "emote-yes" },
    roster: ["kenney-platformer/character-oopi", "kenney-platformer/character-oobi", "kenney-platformer/character-ooli", "kenney-platformer/character-oozi", "kenney-platformer/character-oodi"],
  },
  mini: {
    clips: { idle: "idle", walk: "walk", run: "sprint", jump: "jump", fall: "fall", land: "crouch", die: "die", cheer: "emote-yes" },
    roster: ["kenney-mini-characters/character-female-a", "kenney-mini-characters/character-male-a", "kenney-mini-characters/character-knight", "kenney-mini-characters/character-robot", "kenney-mini-characters/character-alien", "kenney-mini-characters/character-soldier"],
  },
  graveyard: {
    clips: { idle: "idle", walk: "walk", run: "sprint", jump: "jump", fall: "fall", land: "crouch", die: "die", cheer: "emote-yes" },
    roster: ["kenney-graveyard/character-ghost", "kenney-graveyard/character-vampire", "kenney-graveyard/character-skeleton", "kenney-graveyard/character-zombie", "kenney-graveyard/character-keeper"],
  },
  pets: {
    clips: { idle: "idle", walk: "walk", run: "run", jump: "jump", fall: "jump", land: "idle", die: "hurt", cheer: "positive" },
    roster: ["kenney-cube-pets/animal-fox", "kenney-cube-pets/animal-cat", "kenney-cube-pets/animal-dog", "kenney-cube-pets/animal-bunny", "kenney-cube-pets/animal-panda"],
  },
} as const;

const PLATFORMER_HEROES: Record<string, { family: keyof typeof PLATFORMER_FAMILIES; model: string }> = {
  robot: { family: "mini", model: "kenney-mini-characters/character-robot" },
  knight: { family: "mini", model: "kenney-mini-characters/character-knight" },
  soldier: { family: "mini", model: "kenney-mini-characters/character-soldier" },
  zombie: { family: "graveyard", model: "kenney-graveyard/character-zombie" },
  alien: { family: "mini", model: "kenney-mini-characters/character-alien" },
  astronaut: { family: "mini", model: "kenney-mini-characters/character-alien" },
  ghost: { family: "graveyard", model: "kenney-graveyard/character-ghost" },
  skeleton: { family: "graveyard", model: "kenney-graveyard/character-skeleton" },
  vampire: { family: "graveyard", model: "kenney-graveyard/character-vampire" },
  girl: { family: "mini", model: "kenney-mini-characters/character-female-a" },
  woman: { family: "mini", model: "kenney-mini-characters/character-female-b" },
  princess: { family: "mini", model: "kenney-mini-characters/character-female-c" },
  boy: { family: "mini", model: "kenney-mini-characters/character-male-a" },
  man: { family: "mini", model: "kenney-mini-characters/character-male-b" },
  kid: { family: "mini", model: "kenney-mini-characters/character-male-c" },
  diver: { family: "mini", model: "kenney-mini-characters/character-male-d" },
  explorer: { family: "mini", model: "kenney-mini-characters/character-male-e" },
};

function titleCase(text: string): string {
  return text.replace(/\b\w/g, (c) => c.toUpperCase());
}

function cleanHero(hero: string): string {
  return hero.toLowerCase().replace(/^(a|an|the)\s+/, "").trim();
}

function heroKey(hero: string, table: Record<string, unknown>): string | undefined {
  const h = cleanHero(hero);
  if (table[h]) return h;
  const words = h.split(/[^a-z]+/).filter(Boolean);
  if (words.length > 1 && table[words.slice(-2).join(" ")]) return words.slice(-2).join(" ");
  for (let i = words.length - 1; i >= 0; i--) {
    const w = words[i]!.replace(/s$/, "");
    if (table[w]) return w;
    if (table[words[i]!]) return words[i];
  }
  return undefined;
}

export function runnerHeroModel(spec: Pick<ThemeSpec, "hero" | "heroModel" | "environment">, known?: Set<string>): string {
  if (spec.heroModel && known?.has(spec.heroModel) && /^(quaternius-characters|kenney-cube-pets|kenney-mini-characters|quaternius-robot|kenney-graveyard\/character-)/.test(spec.heroModel)) return spec.heroModel;
  const key = heroKey(spec.hero, RUNNER_HEROES);
  return key ? RUNNER_HEROES[key]! : KITS[spec.environment].runner.skins[0]!;
}

function skinName(model: string, index: number, hero?: string): string {
  if (index === 0 && hero && !GENERIC_HEROES.has(cleanHero(hero))) return clipAt(titleCase(cleanHero(hero)), 18);
  const animal = /animal-([a-z-]+)$/.exec(model);
  if (animal) return titleCase(animal[1]!.replace("polar", "polar bear").replace("mallard", "duck").replace(/-/g, " "));
  return NAMES[index % NAMES.length]!;
}

function weatherColors(kit: EnvironmentKit, kind: WeatherKind, spec: ThemeSpec): string[] {
  const fromKit = kit.weatherColors[kind];
  if (fromKit) return fromKit;
  if (kind === "sparks") return [mix(spec.palette.accent, "#ffffff", 0.4), spec.palette.primary];
  if (kind === "fireflies") return [mix(spec.palette.accent, "#e8ff7a", 0.5), "#a8ff5a"];
  return [];
}

function fogRange(thick: number, near: number, far: number, nearDrop: number, farDrop: number) {
  return { near: Math.round(near - nearDrop * thick), far: Math.round(far - farDrop * thick) };
}

function onAccent(accent: string): string {
  return luminance(accent) > 0.35 ? mix(accent, "#120800", 0.85) : "#ffffff";
}

function ground(look: GroundLook): GroundLook {
  return { pattern: look.pattern, color: look.color, detail: look.detail, glow: look.glow ?? "#000000", glowIntensity: look.glowIntensity ?? 0 };
}

function runnerSun(elevation: number): [number, number, number] {
  const e = (elevation * Math.PI) / 180;
  const round = (v: number) => Math.round(v * 1000) / 1000;
  return [round(0.4 * Math.cos(e)), round(Math.sin(e)), round(-0.92 * Math.cos(e))];
}

export function biomeTheme(spec: Pick<ThemeSpec, "environment" | "time" | "palette">): Json {
  const kit = KITS[spec.environment];
  const b = kit.biome;
  if (!b) return { kind: "none", density: 1, colors: {} };
  const look = resolveLook(spec);
  const glow = look.ground.glow ?? look.water.glowColor ?? (b.kind === "lava" ? "#ff5a1f" : "#7ff6ff");
  const colors: Json = { glow };
  if (b.coral) colors.coral = [...b.coral.slice(0, 4), mix(spec.palette.accent, "#ffffff", 0.2)];
  if (b.kelp) colors.kelp = b.kelp;
  if (b.rock) colors.rock = b.rock;
  if (b.obsidian) colors.obsidian = b.obsidian;
  if (b.kind === "lava") colors.magma = look.alt.glow ?? glow;
  if (b.kind === "underwater") colors.bubbles = mix(look.sky.horizon, "#ffffff", 0.75);
  return { kind: b.kind, density: b.density, colors };
}

function words<T extends Json>(defaults: T, extra: Partial<Record<keyof T, string | undefined>>): T {
  const out = { ...defaults } as Json;
  for (const [k, v] of Object.entries(extra)) if (typeof v === "string" && v.trim()) out[k] = v.trim();
  return out as T;
}

export function runnerTheme(spec: ThemeSpec, defaults: Json, known?: Set<string>, extras: string[] = []): Json {
  const kit = KITS[spec.environment];
  const look = resolveLook(spec);
  const r = kit.runner;
  const accent = spec.palette.accent;
  const primary = spec.palette.primary;
  const night = look.time === "night";
  const hero = runnerHeroModel(spec, known);
  const roster = [hero, ...r.skins.filter((m) => m !== hero)].slice(0, 7);
  const d = defaults as Record<string, Json>;
  const thick = Math.min(1, look.fog.thick + (spec.weather === "snow" || spec.weather === "rain" ? 0.15 : 0));
  return {
    ...defaults,
    id: slug(spec.title),
    title: spec.title,
    tagline: spec.tagline,
    words: words(d.words as Json, { coin: spec.words.coin, chaser: spec.words.chaser ?? titleCase(spec.rival), board: spec.words.board }),
    ui: {
      ...(d.ui as Json),
      accent,
      accentText: onAccent(accent),
      panel: rgba(mix(primary, "#0a0f1e", 0.78), 0.84),
      panelEdge: rgba(mix(accent, "#ffffff", 0.6), 0.2),
      good: "#4dff9a",
      logo: [mix(accent, "#ffffff", 0.78), accent, scale(accent, 0.72)],
      logoStroke: mix(primary, "#000000", 0.78),
    },
    sky: {
      top: look.sky.top,
      horizon: look.sky.horizon,
      bottom: look.sky.bottom,
      sun: look.sky.sun,
      sunDirection: runnerSun(look.time === "dusk" || look.time === "dawn" ? Math.max(look.sky.elevation, 4) : Math.max(look.sky.elevation, 40)),
      sunSize: look.sky.sunSize,
      clouds: look.sky.clouds,
      cloudColor: mix(look.fog.color, "#ffffff", 0.6),
      stars: look.sky.stars,
    },
    fog: { color: look.fog.color, ...fogRange(thick, 45, 165, 20, 60) },
    light: {
      hemiSky: mix(look.light.hemiSky, "#ffffff", night ? 0.35 : 0.1),
      hemiGround: look.light.hemiGround,
      hemi: night ? 1.4 : 1.35,
      sun: look.light.sun,
      sunIntensity: night ? 1.9 : look.time === "dusk" ? 2.1 : 2.4,
      exposure: night ? 1.08 : 1.05,
    },
    grade: {
      saturation: look.saturation,
      contrast: 1.08,
      warmth: look.warmth,
      vignette: night ? 0.4 : 0.32,
      bloom: { strength: look.bloom, radius: 0.5, threshold: look.bloom > 0.6 ? 0.72 : 0.82, onPhones: look.bloom > 0.6 },
    },
    weather: { kind: spec.weather, density: spec.weather === "none" ? 0 : spec.weatherDensity, colors: weatherColors(kit, spec.weather, spec) },
    ground: ground(look.ground),
    track: {
      ...(d.track as Json),
      style: r.style,
      ground: look.bed.color,
      groundDetail: look.bed.detail,
      rail: look.bed.rail,
      sleeper: look.bed.sleeper,
      side: look.alt.color,
      sideEdge: look.alt.detail,
      stripeA: accent,
      stripeB: mix(primary, "#111111", 0.8),
      ramp: mix(look.alt.color, look.bed.color, 0.4),
    },
    player: { ...(d.player as Json), model: hero },
    skins: roster.map((model, i) => ({ id: `skin-${i + 1}`, name: skinName(model, i, i === 0 ? spec.hero : undefined), model, price: PRICES[i] ?? 3000 })),
    chaser: { ...(d.chaser as Json), model: r.chaser, tint: r.chaser === hero ? mix(r.chaserTint, "#3a3040", 0.55) : r.chaserTint },
    obstacles: {
      ...(d.obstacles as Json),
      trainFront: r.trainFront,
      trainMiddle: r.trainMiddle,
      trainTail: r.trainTail,
      movingFront: r.trainFront,
      ...(r.trainTint ? { trainTint: r.trainTint } : {}),
      low: r.low,
      lowHeight: r.lowHeight,
      ...(r.lowTint ? { lowTint: r.lowTint } : {}),
    },
    scenery: {
      buildings: r.buildings,
      buildingScale: r.buildingScale,
      ...(r.buildingHeight ? { buildingHeight: r.buildingHeight } : {}),
      ...(r.buildingTint ? { buildingTint: r.buildingTint } : {}),
      setback: r.setback,
      props: r.propHeight ? [...new Set([...r.props, ...extras])] : r.props,
      propScale: r.propScale,
      ...(r.propHeight ? { propHeight: r.propHeight } : {}),
      ...(r.propTint ? { propTint: r.propTint } : {}),
      skyline: r.skyline,
      skylineScale: r.skylineScale,
      ...(r.skylineHeight ? { skylineHeight: r.skylineHeight } : {}),
      ...(r.skylineTint ? { skylineTint: r.skylineTint } : {}),
    },
    coin: { ...(d.coin as Json), emissive: mix(accent, "#ffb300", 0.5) },
    powerups: {
      magnet: { ...((d.powerups as Record<string, Json>).magnet as Json), color: "#ff4d5e" },
      jetpack: { ...((d.powerups as Record<string, Json>).jetpack as Json), color: mix(primary, "#4dc3ff", 0.4) },
      multiplier: { ...((d.powerups as Record<string, Json>).multiplier as Json), color: "#b86bff" },
    },
    board: { color: primary, glow: accent },
    particles: { coin: mix(accent, "#ffe07a", 0.5), dust: look.alt.color, spark: accent, jet: mix(accent, "#ffb347", 0.5) },
    biome: biomeTheme(spec),
    music: MUSIC[spec.music],
    hook: { idea: spec.hook },
  };
}

export function kartTheme(spec: ThemeSpec, defaults: Json, extras: string[] = []): Json {
  const kit = KITS[spec.environment];
  const look = resolveLook(spec);
  const k = kit.kart;
  const accent = spec.palette.accent;
  const primary = spec.palette.primary;
  const night = look.time === "night";
  const d = defaults as Record<string, Json>;
  const racerColors = [accent, primary, mix(primary, "#ffffff", 0.45), mix(accent, "#ff4d5e", 0.55), mix(primary, "#7dff7a", 0.5), mix(accent, "#5ad1ff", 0.5), mix(primary, "#ff9ad8", 0.5)];
  const player = d.player as Json;
  const rivals = (d.rivals as unknown as Json[]).map((rival, i) => ({ id: rival.id, name: rival.name, model: k.karts[(i + 1) % k.karts.length], color: racerColors[(i + 1) % racerColors.length] }));
  const thick = Math.min(1, look.fog.thick + (spec.weather === "snow" || spec.weather === "rain" ? 0.15 : 0));
  return {
    ...defaults,
    id: slug(spec.title),
    title: spec.title,
    tagline: spec.tagline,
    words: words(d.words as Json, { boost: spec.words.boost }),
    ui: {
      ...(d.ui as Json),
      theme: spec.hud,
      overrides: {
        accent,
        onAccent: onAccent(accent),
        panel: `linear-gradient(180deg, ${rgba(mix(primary, "#0a1030", 0.7), 0.94)}, ${rgba(mix(primary, "#050818", 0.85), 0.94)})`,
        color: "#ffffff",
        muted: "rgba(255,255,255,.72)",
        stroke: `4px ${mix(primary, "#000000", 0.8)}`,
      },
      logo: [mix(accent, "#ffffff", 0.78), accent, scale(accent, 0.72)],
      logoStroke: mix(primary, "#000000", 0.8),
    },
    sky: {
      mode: look.sky.physical ? "physical" : "gradient",
      elevation: look.sky.elevation,
      azimuth: look.sky.azimuth,
      turbidity: 3.2,
      rayleigh: 1.6,
      clouds: look.sky.clouds,
      brightness: 0.55,
      envIntensity: night ? 0.45 : 0.35,
      top: look.sky.top,
      horizon: look.sky.horizon,
      bottom: look.sky.bottom,
      sun: look.sky.sun,
      sunSize: look.sky.sunSize,
      cloudColor: mix(look.fog.color, "#ffffff", 0.6),
      stars: look.sky.stars,
    },
    fog: { color: look.fog.color, ...fogRange(thick, 140, 460, 70, 200) },
    light: {
      hemiSky: mix(look.light.hemiSky, "#ffffff", night ? 0.3 : 0),
      hemiGround: look.light.hemiGround,
      hemi: night ? 1.5 : look.time === "dusk" ? 1.4 : 0.75,
      sun: look.light.sun,
      sunIntensity: night ? 1.9 : look.time === "dusk" ? 2.1 : 2.3,
    },
    grade: look.grade,
    gradeTweaks: { exposure: night ? 1.15 : look.time === "dusk" ? 1.02 : 0.95, warmth: look.warmth, contrast: 1.08, saturation: look.saturation },
    bloom: { strength: look.bloom, radius: 0.45, threshold: look.bloom > 0.6 ? 0.78 : 0.9 },
    vignette: night ? 0.36 : 0.28,
    weather: { kind: spec.weather, density: spec.weather === "none" ? 0 : spec.weatherDensity, colors: weatherColors(kit, spec.weather, spec) },
    ground: ground(look.ground),
    runoff: ground(look.alt),
    track: {
      ...(d.track as Json),
      asphalt: look.road.asphalt,
      asphaltDetail: look.road.detail,
      line: look.road.line,
      curbA: look.road.curbA,
      curbB: look.road.curbB,
      wallA: look.road.wallA,
      wallB: look.road.wallB,
      pad: accent,
      padGlow: mix(accent, "#ffffff", 0.5),
    },
    player: { ...player, model: k.karts[0], color: racerColors[0] },
    rivals,
    scenery: {
      ...(d.scenery as Json),
      trees: k.trees,
      bushes: extras.length ? { ...k.bushes, models: [...new Set([...k.bushes.models, ...extras])] } : k.bushes,
      rocks: k.rocks,
      stands: k.stands,
      tents: k.tents,
      flags: k.flags,
      billboards: k.billboards,
      gantry: k.gantry,
    },
    particles: { drift: [mix(accent, "#7fd6ff", 0.4), mix(accent, "#ff9a2e", 0.5), mix(primary, "#d77bff", 0.5)], dust: look.alt.color, boost: mix(accent, "#ffb347", 0.5), spark: mix(accent, "#ffe07a", 0.5), confetti: accent },
    biome: biomeTheme(spec),
    music: MUSIC[spec.music],
    hook: { idea: spec.hook },
  };
}

function platformerRoster(spec: ThemeSpec): { clips: Json; models: string[] } {
  const petKey = heroKey(spec.hero, RUNNER_HEROES);
  const petModel = petKey ? RUNNER_HEROES[petKey]! : null;
  if (petModel?.startsWith("kenney-cube-pets/")) {
    const family = PLATFORMER_FAMILIES.pets;
    return { clips: { ...family.clips }, models: [petModel, ...family.roster.filter((m) => m !== petModel)].slice(0, 5) };
  }
  const key = heroKey(spec.hero, PLATFORMER_HEROES);
  if (key) {
    const pick = PLATFORMER_HEROES[key]!;
    const family = PLATFORMER_FAMILIES[pick.family];
    return { clips: { ...family.clips }, models: [pick.model, ...family.roster.filter((m) => m !== pick.model)].slice(0, 5) };
  }
  const family = spec.environment === "haunted" ? PLATFORMER_FAMILIES.graveyard : spec.environment === "space" || spec.environment === "neon" ? PLATFORMER_FAMILIES.mini : PLATFORMER_FAMILIES.kenney;
  return { clips: { ...family.clips }, models: [...family.roster].slice(0, 5) };
}

function platformerLook(spec: ThemeSpec, time: TimeOfDay, variant: number, extras: string[] = []): Json {
  const kit = KITS[spec.environment];
  const look = resolveLook({ ...spec, time }, variant);
  const p = kit.platformer;
  const night = look.time === "night";
  const thick = Math.min(1, look.fog.thick + (spec.weather === "snow" || spec.weather === "rain" ? 0.1 : 0));
  return {
    sky: {
      mode: look.sky.physical ? "physical" : "gradient",
      elevation: look.sky.elevation,
      azimuth: look.sky.azimuth,
      turbidity: 2.5,
      rayleigh: 1.2,
      clouds: look.sky.clouds,
      brightness: 0.55,
      envIntensity: night ? 0.45 : 0.35,
      top: look.sky.top,
      horizon: look.sky.horizon,
      bottom: look.sky.bottom,
      sun: look.sky.sun,
      sunSize: look.sky.sunSize,
      cloudColor: mix(look.fog.color, "#ffffff", 0.6),
      stars: look.sky.stars,
    },
    fog: { color: look.fog.color, ...fogRange(thick, 45, 160, 18, 55) },
    light: { hemiSky: mix(look.light.hemiSky, "#ffffff", night ? 0.3 : 0), hemiGround: look.light.hemiGround, hemi: night ? 1.6 : look.time === "dusk" ? 1.25 : 0.85, sun: look.light.sun, sunIntensity: night ? 2.0 : 2.3 },
    grade: look.grade,
    gradeTweaks: { exposure: night ? 1.18 : look.time === "dusk" ? 1.0 : 0.95, warmth: look.warmth, saturation: look.saturation },
    weather: { kind: spec.weather, density: spec.weather === "none" ? 0 : spec.weatherDensity, colors: weatherColors(kit, spec.weather, spec) },
    top: look.platform.top,
    side: look.platform.side,
    stone: look.platform.stone,
    stoneSide: look.platform.stoneSide,
    water: look.water.color,
    waterDetail: look.water.detail,
    waterPattern: look.water.pattern,
    waterGlow: look.water.glow,
    waterGlowColor: look.water.glowColor ?? "#000000",
    decor: [...new Set([...p.decor, ...extras])],
    ...(p.decorTint ? { decorTint: p.decorTint } : {}),
    decorHeight: 1,
    backdrop: p.backdrop,
    ...(p.backdropTint ? { backdropTint: p.backdropTint } : {}),
    backdropHeight: p.backdropHeight,
  };
}

export function platformerTheme(spec: ThemeSpec, defaults: Json, extras: string[] = []): Json {
  const kit = KITS[spec.environment];
  const accent = spec.palette.accent;
  const primary = spec.palette.primary;
  const d = defaults as Record<string, Json>;
  const roster = platformerRoster(spec);
  const start = TIME_CYCLE.indexOf(spec.time);
  const times = kit.fixedTime ? [spec.time, spec.time, spec.time] : [0, 1, 2].map((i) => TIME_CYCLE[(start + i) % TIME_CYCLE.length]!);
  const dark = spec.hud === "neon" || spec.hud === "glass" || spec.hud === "arcade" || spec.hud === "minimal";
  return {
    ...defaults,
    id: slug(spec.title),
    title: spec.title,
    tagline: spec.tagline,
    words: words(d.words as Json, { coin: spec.words.coin, star: spec.words.star, goal: spec.words.goal, level: spec.words.level }),
    ui: {
      ...(d.ui as Json),
      theme: spec.hud,
      overrides: dark
        ? { accent, onAccent: onAccent(accent), panel: `linear-gradient(180deg, ${rgba(mix(primary, "#0a1030", 0.7), 0.94)}, ${rgba(mix(primary, "#050818", 0.85), 0.94)})`, color: "#ffffff", muted: "rgba(255,255,255,.72)" }
        : { accent, onAccent: onAccent(accent), panel: `linear-gradient(180deg, #fffaf2, ${mix(accent, "#fff3e6", 0.82)})`, color: mix(primary, "#2a1a10", 0.7), muted: rgba(mix(primary, "#2a1a10", 0.7), 0.7), border: "3px solid #ffffff" },
      logo: [mix(accent, "#ffffff", 0.78), accent, scale(accent, 0.72)],
      logoStroke: mix(primary, "#000000", 0.75),
      star: mix(accent, "#ffd23f", 0.4),
    },
    player: { ...(d.player as Json), clips: roster.clips },
    skins: roster.models.map((model, i) => ({ id: `skin-${i + 1}`, name: skinName(model, i + 7, i === 0 && spec.hero !== "hero" ? spec.hero : undefined), model, stars: [0, 3, 5, 7, 9][i] ?? 9 })),
    enemy: { ...(d.enemy as Json), model: kit.platformer.enemy.model, height: kit.platformer.enemy.height, tint: kit.platformer.enemy.tint, walk: kit.platformer.enemy.walk, die: kit.platformer.enemy.die },
    mover: { top: accent, side: scale(accent, 0.62), stripe: mix(primary, "#000000", 0.7) },
    looks: times.map((time, i) => platformerLook(spec, time, i, extras)),
    particles: { ...(d.particles as Json), dust: KITS[spec.environment].look.alt.color, star: mix(accent, "#fff3a0", 0.5), poof: kit.platformer.enemy.tint, checkpoint: accent },
    biome: biomeTheme(spec),
    music: MUSIC[spec.music],
    hook: { idea: spec.hook },
  };
}

export function slug(text: string): string {
  return (
    text
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "my-game"
  );
}

const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

function literal(value: unknown): string {
  if (typeof value === "number") return Number.isInteger(value) ? String(value) : String(Math.round(value * 10000) / 10000);
  if (typeof value === "string" && value.includes('"') && !value.includes("'") && !value.includes("\\")) return `'${value}'`;
  return JSON.stringify(value);
}

const WEATHER_UNION = '"none" | "snow" | "rain" | "embers" | "ash" | "leaves" | "petals" | "sparks" | "bubbles" | "dust" | "fireflies"';
const PATTERN_UNION = '"plain" | "water" | "grass" | "snow" | "sand" | "dunes" | "rock" | "cracks" | "lava" | "grid" | "seabed" | "moon" | "leaves" | "tiles" | "jungle"';

function castFor(path: string[], value: unknown): string | null {
  if (typeof value !== "string") return null;
  const key = path.at(-1);
  const parent = path.at(-2);
  if (key === "style" && parent === "track" && (value === "rails" || value === "road")) return '"rails" | "road"';
  if (key === "kind" && parent === "weather") return WEATHER_UNION;
  if ((key === "pattern" && (parent === "ground" || parent === "runoff")) || key === "waterPattern") return PATTERN_UNION;
  if (key === "mode" && parent === "sky" && (value === "physical" || value === "gradient")) return '"physical" | "gradient"';
  if (key === "kind" && parent === "biome") return '"none" | "underwater" | "lava"';
  return null;
}

export function serialize(value: unknown, indent = 0, path: string[] = []): string {
  const pad = "  ".repeat(indent);
  const inner = "  ".repeat(indent + 1);
  if (value === null || typeof value !== "object") {
    const cast = castFor(path, value);
    return cast ? `${literal(value)} as ${cast}` : literal(value);
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    const flat = value.every((v) => v === null || typeof v !== "object");
    const oneLine = `[${value.map((v, i) => serialize(v, 0, [...path, String(i)])).join(", ")}]`;
    if (flat && oneLine.length <= 110) return oneLine;
    return `[\n${value.map((v, i) => `${inner}${serialize(v, indent + 1, [...path, String(i)])},`).join("\n")}\n${pad}]`;
  }
  const entries = Object.entries(value as Json).filter(([, v]) => v !== undefined);
  if (entries.length === 0) return "{}";
  const key = (k: string) => (IDENT.test(k) ? k : JSON.stringify(k));
  const oneLine = `{ ${entries.map(([k, v]) => `${key(k)}: ${serialize(v, 0, [...path, k])}`).join(", ")} }`;
  if (oneLine.length <= 110 && !oneLine.includes("\n")) return oneLine;
  return `{\n${entries.map(([k, v]) => `${inner}${key(k)}: ${serialize(v, indent + 1, [...path, k])},`).join("\n")}\n${pad}}`;
}

export function themeHeader(source: string): string {
  const at = source.indexOf("export const THEME");
  return at > 0 ? source.slice(0, at) : 'import type { Theme } from "./theme-types";\n\n';
}

export function buildTheme(templateId: string, spec: ThemeSpec, defaults: Json, known?: Set<string>, extras: string[] = []): Json {
  if (templateId === "runner") return runnerTheme(spec, defaults, known, extras);
  if (templateId === "kart") return kartTheme(spec, defaults, extras);
  if (templateId === "platformer") return platformerTheme(spec, defaults, extras);
  throw new Error(`No theme builder for template ${templateId}`);
}

export function renderThemeSource(templateId: string, spec: ThemeSpec, defaults: Json, currentSource: string, known?: Set<string>, extras: string[] = []): string {
  const theme = buildTheme(templateId, spec, defaults, known, extras);
  return `${themeHeader(currentSource)}export const THEME: Theme = ${serialize(theme)};\n`;
}
