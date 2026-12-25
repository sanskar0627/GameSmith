import { generateText, Output, type LanguageModel } from "ai";

import type { GameBrief } from "@/lib/workspace/types";

import { searchAssets } from "../assets-tool";
import type { SdkUsage } from "../usage";
import { briefText, fallbackSpec } from "./fallback";
import { renderThemeSource } from "./render";
import {
  ENVIRONMENTS,
  HUDS,
  looseThemeSpecSchema,
  MOODS,
  themeSpecSchema,
  TIMES,
  WEATHERS,
  type LooseThemeSpec,
  type ThemeSpec,
} from "./spec";

export type CompileResult = { spec: ThemeSpec; source: "model" | "fallback"; usage?: SdkUsage; error?: string };

export const THEME_COMPILER = `You are GameSmith's art director. From an approved game brief, choose the look of the game as a small JSON theme spec. A fixed template renders it, so pick from the allowed values only.
Fields:
- environment: one of ${ENVIRONMENTS.join(", ")}. The world the brief describes (volcano -> lava, ocean/reef -> underwater, synthwave/cyberpunk -> neon, ice/winter -> snow, temple/rainforest -> jungle, fall foliage -> autumn, ghosts/graveyard -> haunted, streets/subway -> city, farm/hills -> meadow).
- time: one of ${TIMES.join(", ")}. Use what the brief says (sunset -> dusk); otherwise what suits the world.
- weather: one of ${WEATHERS.join(", ")}; weatherDensity 0 to 1 (0.6 is a clear, visible amount). Snowy worlds snow, lava embers or ash, autumn leaves, underwater bubbles, desert dust, neon sparks or rain, jungle fireflies.
- title (max 40 chars) and tagline (max 90 chars): use the brief's title; the tagline is one punchy line.
- palette: primary and accent as #rrggbb. Accent is the HUD and highlight color and must pop against the world.
- hero: the player character as a short noun from the brief ("fox", "astronaut", "robot", "knight"); rival: the chaser or rivals ("the yeti").
- words: optional in-world names: coin, chaser, board, boost, star, goal, level (1 to 2 words each).
- props: up to 6 short set-dressing nouns the world should show.
- music: one of ${MOODS.join(", ")}. hud: one of ${HUDS.join(", ")}.
- hook: the signature idea in one sentence (a visual motif or twist mechanic this game is remembered for).
Return only the JSON object.`;

const HEX = /^#[0-9a-fA-F]{6}$/;

function pick<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  if (typeof value !== "string") return fallback;
  const v = value.trim().toLowerCase();
  return (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
}

function text(value: unknown, max: number, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const v = value.replace(/\s+/g, " ").trim();
  if (!v) return fallback;
  if (v.length <= max) return v;
  const cut = v.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return (space > max * 0.5 ? cut.slice(0, space) : cut).replace(/[\s,;:.]+$/, "");
}

function color(value: unknown, fallback: string): string {
  return typeof value === "string" && HEX.test(value.trim()) ? value.trim().toLowerCase() : fallback;
}

export function mergeSpec(raw: LooseThemeSpec | null | undefined, fallback: ThemeSpec): ThemeSpec {
  if (!raw) return fallback;
  const density = typeof raw.weatherDensity === "string" ? Number.parseFloat(raw.weatherDensity) : raw.weatherDensity;
  const weather = pick(raw.weather, WEATHERS, fallback.weather);
  const words: ThemeSpec["words"] = {};
  const limits: Record<keyof ThemeSpec["words"], number> = { coin: 18, chaser: 24, board: 18, boost: 18, star: 18, goal: 18, level: 18 };
  for (const key of Object.keys(limits) as (keyof ThemeSpec["words"])[]) {
    const value = raw.words?.[key];
    if (typeof value === "string" && value.trim()) words[key] = text(value, limits[key], value);
  }
  const props = (Array.isArray(raw.props) ? raw.props : []).filter((p) => typeof p === "string" && !!p.trim()).map((p) => text(p, 30, p)).slice(0, 6);
  const merged: ThemeSpec = {
    environment: pick(raw.environment, ENVIRONMENTS, fallback.environment),
    time: pick(raw.time, TIMES, fallback.time),
    weather,
    weatherDensity: weather === "none" ? 0 : Number.isFinite(density) ? Math.min(1, Math.max(0.2, density as number)) : Math.max(fallback.weatherDensity, 0.5),
    title: text(raw.title, 40, fallback.title),
    tagline: text(raw.tagline, 90, fallback.tagline),
    palette: { primary: color(raw.palette?.primary, fallback.palette.primary), accent: color(raw.palette?.accent, fallback.palette.accent) },
    hero: text(raw.hero, 40, fallback.hero),
    heroModel: typeof raw.heroModel === "string" && raw.heroModel.trim() ? raw.heroModel.trim().slice(0, 80) : undefined,
    rival: text(raw.rival, 40, fallback.rival),
    words,
    props,
    music: pick(raw.music, MOODS, fallback.music),
    hud: pick(raw.hud, HUDS, fallback.hud),
    hook: text(raw.hook, 240, fallback.hook),
  };
  return themeSpecSchema.parse(merged);
}

function jsonIn(output: string): unknown {
  const unfenced = output.replace(/```(?:json)?/gi, "");
  const start = unfenced.indexOf("{");
  const end = unfenced.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(unfenced.slice(start, end + 1));
  } catch {
    return null;
  }
}

function tolerant(raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (key === "words" && value && typeof value === "object") out.words = Object.fromEntries(Object.entries(value as Record<string, unknown>).filter(([, v]) => typeof v === "string"));
    else if (key === "props" && Array.isArray(value)) out.props = value.filter((v) => typeof v === "string");
    else if (key === "palette" && value && typeof value === "object") out.palette = Object.fromEntries(Object.entries(value as Record<string, unknown>).filter(([k, v]) => (k === "primary" || k === "accent") && typeof v === "string"));
    else if (key === "weatherDensity" && (typeof value === "number" || typeof value === "string")) out.weatherDensity = value;
    else if (typeof value === "string") out[key] = value;
  }
  return out;
}

export async function compileThemeSpec(input: {
  brief: GameBrief;
  templateId: string;
  model: LanguageModel | null;
  structured?: boolean;
  abortSignal?: AbortSignal;
}): Promise<CompileResult> {
  const fallback = fallbackSpec(input.brief, input.templateId);
  if (!input.model) return { spec: fallback, source: "fallback" };
  const prompt = `Template: ${input.templateId}\nBrief:\n${JSON.stringify(input.brief, null, 1)}\n\nKeyword guess (use it unless the brief says otherwise): ${JSON.stringify({ environment: fallback.environment, time: fallback.time, weather: fallback.weather, hero: fallback.hero })}`;
  const signal = input.abortSignal ? AbortSignal.any([input.abortSignal, AbortSignal.timeout(45_000)]) : AbortSignal.timeout(45_000);
  try {
    if (input.structured !== false) {
      const result = await generateText({
        model: input.model,
        instructions: THEME_COMPILER,
        prompt,
        output: Output.object({ schema: looseThemeSpecSchema }),
        maxOutputTokens: 1_200,
        maxRetries: 1,
        abortSignal: signal,
      });
      return { spec: mergeSpec(result.output as LooseThemeSpec, fallback), source: "model", usage: result.totalUsage as SdkUsage };
    }
    const result = await generateText({
      model: input.model,
      instructions: THEME_COMPILER,
      prompt: `${prompt}\n\nReply with the JSON object only.`,
      maxOutputTokens: 1_200,
      maxRetries: 1,
      abortSignal: signal,
    });
    const parsed = looseThemeSpecSchema.safeParse(tolerant(jsonIn(result.text)));
    if (!parsed.success) return { spec: fallback, source: "fallback", usage: result.totalUsage as SdkUsage, error: "The theme reply was not valid JSON" };
    return { spec: mergeSpec(parsed.data, fallback), source: "model", usage: result.totalUsage as SdkUsage };
  } catch (error) {
    return { spec: fallback, source: "fallback", error: (error as Error).message?.slice(0, 200) };
  }
}

export type CompiledTheme = { path: string; content: string; spec: ThemeSpec; extras: string[] };

const DRESSING = new Set(["nature", "prop", "obstacle", "building", "pickup"]);

export function setDressing(props: string[], limit = 3): string[] {
  const picked: string[] = [];
  for (const noun of props) {
    const head = noun.toLowerCase().split(/[^a-z]+/).filter(Boolean).at(-1)?.replace(/(es|s)$/, "") ?? "";
    if (head.length < 3) continue;
    const hit = searchAssets({ query: noun, limit: 8 }).find((a) => DRESSING.has(a.category) && !a.animations && a.triangles <= 4000 && a.id.split("/")[1]!.includes(head) && !/coin|key|jewel|heart|star/.test(a.id) && !picked.includes(a.id));
    if (hit) picked.push(hit.id);
    if (picked.length >= limit) break;
  }
  return picked;
}

export function themeFileFor(templateId: string, spec: ThemeSpec, defaults: Record<string, unknown>, currentSource: string, known?: Set<string>): CompiledTheme {
  const extras = setDressing(spec.props);
  return { path: "src/game/theme.ts", content: renderThemeSource(templateId, spec, defaults, currentSource, known, extras), spec, extras };
}

export function specSummary(spec: ThemeSpec): string {
  const weather = spec.weather === "none" ? "no weather" : `${spec.weather} (${Math.round(spec.weatherDensity * 100)}%)`;
  return `${spec.environment} world at ${spec.time}, ${weather}, hero ${spec.hero}, rival ${spec.rival}, accent ${spec.palette.accent}, ${spec.music} music, ${spec.hud} HUD. Signature idea: ${spec.hook}`;
}

export { briefText };
