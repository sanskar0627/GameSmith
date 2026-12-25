import type { GameBrief } from "@/lib/workspace/types";

import type { Environment, HudSkin, Mood, ThemeSpec, TimeOfDay, WeatherKind } from "./spec";

type Rule<T> = { value: T; re: RegExp };

const ENVIRONMENT_RULES: Rule<Environment>[] = [
  { value: "underwater", re: /under\s*water|undersea|ocean floor|sea\s*bed|seabed|coral|reef|abyss|deep sea|submarine|mermaid|atlantis|aquatic|sunken/i },
  { value: "space", re: /(?<!press\s)\bspace\b(?!\s*(bar|key|to\b))|outer space|galaxy|galactic|planet|\bmoon\b|lunar|\bmars\b|martian|asteroid|cosmic|nebula|orbit|starship|space\s*ship|astronaut|alien world|zero.?g/i },
  { value: "lava", re: /\blava|volcan|magma|molten|inferno|hellfire|\bhell\b|caldera|obsidian|scorch|fire\s*(world|land|island|realm)/i },
  { value: "snow", re: /snow|\bice\b|\bicy\b|frozen|frost|winter|arctic|antarctic|polar|blizzard|glacier|tundra|yeti|penguin|igloo|\bsled|\bski(ing|er)?\b/i },
  { value: "neon", re: /\bneon|cyber|synth\s*wave|synthwave|retro\s*wave|\boutrun\b|vaporwave|\btron\b|\b80s\b|night\s*city|\bholo(gram|graphic)?s?\b|glow\s*city|\blasers?\b/i },
  { value: "haunted", re: /\bhaunt|\bghost|\bspook|graveyard|cemetery|halloween|\bzombie|\bvampire|\bcrypts?\b|\bskeleton|\bwitch|\bcreepy|\bhorror/i },
  { value: "desert", re: /\bdesert|\bsand(?!box)|\bdunes?\b|sahara|egypt|pyramid|cactus|cacti|canyon|\bmesas?\b|wild\s*west|cowboy|\boasis|savanna/i },
  { value: "jungle", re: /jungle|rain\s*forest|tropical|\bamazon|\bvines?\b|temple ruins|aztec|\bmaya|safari|\btiki\b|swamp/i },
  { value: "autumn", re: /autumn|fall (foliage|colou?rs|leaves)|in the fall\b|harvest|\bmaple|pumpkin patch|orchard|thanksgiving|falling leaves/i },
  { value: "city", re: /\bcity\b|urban|street|subway|metro|downtown|rooftop|skyline|traffic|highway|train station|graffiti/i },
  { value: "meadow", re: /meadow|grass|farm|countryside|village|garden|spring|hills|forest|woods|park|island/i },
];

const TIME_RULES: Rule<TimeOfDay>[] = [
  { value: "dusk", re: /dusk|sunset|twilight|evening|golden hour|sundown/i },
  { value: "night", re: /\bnight|midnight|moonlit|moonlight|starry|starlit|after dark|\bdark\b|nocturnal/i },
  { value: "dawn", re: /dawn|sunrise|daybreak|morning/i },
  { value: "day", re: /\bday\b|daytime|sunny|noon|bright|midday/i },
];

const WEATHER_RULES: Rule<WeatherKind>[] = [
  { value: "snow", re: /snow|blizzard|flurr/i },
  { value: "rain", re: /\brain(?!\s*forest)\b|\brainy\b|(?<!sand\s?|dust\s?)storm|downpour|monsoon|drizzle|thunder/i },
  { value: "embers", re: /\bember|cinder/i },
  { value: "ash", re: /\bash\b|ashfall|soot/i },
  { value: "leaves", re: /leaves|leaf|autumn|\bfall\b foliage/i },
  { value: "petals", re: /petal|blossom|sakura|cherry/i },
  { value: "bubbles", re: /bubble/i },
  { value: "dust", re: /sand\s*storm|dust\s*storm|\bdust/i },
  { value: "fireflies", re: /firefl|glow\s*bug|lightning bug/i },
  { value: "sparks", re: /\bsparks?\b|sparkling|electric (storm|sparks)/i },
];

const ENV_DEFAULTS: Record<Environment, { time: TimeOfDay; weather: WeatherKind; density: number; mood: Mood; hud: HudSkin; primary: string; accent: string }> = {
  meadow: { time: "day", weather: "none", density: 0, mood: "upbeat", hud: "arcade", primary: "#4fb35a", accent: "#ffcf33" },
  city: { time: "day", weather: "none", density: 0, mood: "driving", hud: "arcade", primary: "#3f8ee8", accent: "#ffcf33" },
  snow: { time: "day", weather: "snow", density: 0.6, mood: "dreamy", hud: "glass", primary: "#8fd3ff", accent: "#ff8a3d" },
  desert: { time: "day", weather: "dust", density: 0.35, mood: "driving", hud: "arcade", primary: "#e0a25a", accent: "#2fb8c8" },
  lava: { time: "dusk", weather: "embers", density: 0.7, mood: "epic", hud: "arcade", primary: "#ff5a1f", accent: "#ffc23d" },
  jungle: { time: "day", weather: "fireflies", density: 0.35, mood: "upbeat", hud: "storybook", primary: "#2f9e4a", accent: "#ffb52e" },
  neon: { time: "night", weather: "sparks", density: 0.4, mood: "driving", hud: "neon", primary: "#ff3df2", accent: "#3df2ff" },
  space: { time: "night", weather: "sparks", density: 0.25, mood: "epic", hud: "glass", primary: "#7a5cff", accent: "#5ff7ff" },
  underwater: { time: "day", weather: "bubbles", density: 0.6, mood: "dreamy", hud: "glass", primary: "#1fb5c9", accent: "#ffd24a" },
  autumn: { time: "day", weather: "leaves", density: 0.6, mood: "chill", hud: "storybook", primary: "#d9672a", accent: "#ffcf5a" },
  haunted: { time: "night", weather: "fireflies", density: 0.4, mood: "spooky", hud: "neon", primary: "#7b4dff", accent: "#9dff5a" },
};

const MOOD_RULES: Rule<Mood>[] = [
  { value: "spooky", re: /spook|creepy|haunt|horror|eerie/i },
  { value: "epic", re: /epic|heroic|intense|boss|battle|war/i },
  { value: "chill", re: /chill|relax|cozy|calm|peaceful|lofi|lo-fi/i },
  { value: "dreamy", re: /dream|magic|whimsical|serene|ethereal/i },
  { value: "driving", re: /fast|speed|race|racing|rush|turbo|adrenaline/i },
  { value: "upbeat", re: /happy|cheerful|fun|cute|bouncy|upbeat/i },
];

export function briefText(brief: Partial<GameBrief> | null | undefined, extra = ""): string {
  if (!brief) return extra;
  return [brief.title, brief.pitch, brief.world, brief.style, brief.feel, brief.challenge, brief.loop, brief.goal, extra].filter((v) => typeof v === "string" && v).join("\n");
}

function first<T>(rules: Rule<T>[], text: string): T | undefined {
  let best: { value: T; at: number } | undefined;
  for (const rule of rules) {
    const match = rule.re.exec(text);
    if (match && (!best || match.index < best.at)) best = { value: rule.value, at: match.index };
  }
  return best?.value;
}

function ordered<T>(rules: Rule<T>[], text: string): T | undefined {
  return rules.find((r) => r.re.test(text))?.value;
}

export function detectEnvironment(text: string, fallback: Environment): Environment {
  return ordered(ENVIRONMENT_RULES, text) ?? fallback;
}

export const HERO_WORDS = [
  "fox", "cat", "dog", "puppy", "kitten", "penguin", "panda", "bunny", "rabbit", "tiger", "lion", "monkey", "bear", "polar bear", "yeti", "dragon", "unicorn",
  "chick", "chicken", "pig", "cow", "deer", "goat", "elephant", "giraffe", "zebra", "raccoon", "squirrel", "koala", "mouse", "hamster", "crab", "fish", "axolotl",
  "bee", "beaver", "parrot", "eagle", "duck", "ninja", "knight", "pirate", "wizard", "witch", "cowboy", "viking", "astronaut", "robot", "zombie", "skeleton",
  "ghost", "vampire", "soldier", "chef", "doctor", "elf", "goblin", "alien", "princess", "girl", "boy", "woman", "man", "kid", "explorer", "diver", "surfer",
  "skater", "racer", "driver", "hero", "runner",
];

const GENERIC_ROLES = new Set(["hero", "runner", "racer", "driver", "kid", "man", "woman", "boy", "girl"]);

export function detectHero(text: string): string | undefined {
  return heroIn(text, (w) => !GENERIC_ROLES.has(w)) ?? heroIn(text, () => true);
}

function heroIn(text: string, allowed: (word: string) => boolean): string | undefined {
  const lower = text.toLowerCase();
  let best: { word: string; at: number } | undefined;
  for (const word of HERO_WORDS) {
    if (!allowed(word)) continue;
    const match = new RegExp(`\\b${word}s?\\b`).exec(lower);
    if (match && (!best || match.index < best.at || (match.index === best.at && word.length > best.word.length))) best = { word, at: match.index };
  }
  return best?.word;
}

function titleCase(text: string): string {
  return text.replace(/\b\w/g, (c) => c.toUpperCase());
}

function clip(text: string, max: number): string {
  const value = text.replace(/\s+/g, " ").trim();
  if (value.length <= max) return value;
  const cut = value.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return (space > max * 0.5 ? cut.slice(0, space) : cut).replace(/[\s,;:.]+$/, "");
}

const TITLE_WORDS: Record<Environment, string> = {
  meadow: "Meadow Dash",
  city: "Rail Rush",
  snow: "Frost Run",
  desert: "Dune Dash",
  lava: "Lava Rush",
  jungle: "Jungle Jam",
  neon: "Neon Drift",
  space: "Star Run",
  underwater: "Deep Dive",
  autumn: "Maple Run",
  haunted: "Ghost Lane",
};

const RIVALS: Record<Environment, string> = {
  meadow: "the farmer",
  city: "the guard",
  snow: "the yeti",
  desert: "the sheriff",
  lava: "the lava golem",
  jungle: "the gorilla",
  neon: "the drone",
  space: "the alien",
  underwater: "the shark",
  autumn: "the scarecrow",
  haunted: "the ghost",
};

export function fallbackSpec(brief: Partial<GameBrief> | null | undefined, templateId: string, prompt = ""): ThemeSpec {
  const text = briefText(brief, prompt);
  const environment = detectEnvironment(text, templateId === "runner" ? "city" : "meadow");
  const defaults = ENV_DEFAULTS[environment];
  const time = first(TIME_RULES, text) ?? defaults.time;
  const weather = ordered(WEATHER_RULES, text) ?? defaults.weather;
  const hero = detectHero(text) ?? (templateId === "kart" ? "racer" : "hero");
  const title = clip(brief?.title?.trim() || TITLE_WORDS[environment], 40);
  const tagline = clip(brief?.pitch?.trim() || brief?.loop?.trim() || `A ${environment} ${templateId} adventure.`, 90);
  return {
    environment,
    time,
    weather,
    weatherDensity: weather === "none" ? 0 : weather === defaults.weather ? Math.max(defaults.density, 0.5) : 0.6,
    title: title || "My Game",
    tagline: tagline || "Play, improve, try again.",
    palette: { primary: defaults.primary, accent: defaults.accent },
    hero,
    rival: RIVALS[environment],
    words: {},
    props: [],
    music: ordered(MOOD_RULES, text) ?? defaults.mood,
    hud: defaults.hud,
    hook: clip(brief?.challenge?.trim() || brief?.feel?.trim() || `A ${titleCase(environment)} world with ${weather === "none" ? "a signature twist" : weather}.`, 240),
  };
}

export function environmentDefaults(environment: Environment) {
  return ENV_DEFAULTS[environment];
}
