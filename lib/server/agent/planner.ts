import "server-only";

import { generateText, Output, type LanguageModel } from "ai";

import { planSchema, type GamePlan } from "@/lib/workspace/plan";
import type { GameBrief } from "@/lib/workspace/types";

import { GENRES, genreCatalog, getGenre, renderGenre, type GenrePlaybook } from "./knowledge/genres";
import { STYLES, styleCatalog, getStyle } from "./knowledge/styles";
import { type SdkUsage, usageFromError } from "./usage";

const KEYWORDS: Record<string, RegExp> = {
  platformer: /platform|jump|mario|collect.*(coin|star)/i,
  "endless-runner": /runner|endless|lane|dodge.*(run|forward)|subway/i,
  "arena-shooter": /shoot|shooter|twin.?stick|bullet|blaster|asteroids/i,
  puzzle: /puzzle|sokoban|match.?3|grid|tile|push.*box|connect/i,
  racing: /rac(e|ing|er)|kart|drift|car|lap/i,
  "tower-defense": /tower|defen[cs]e|creep|waves.*path/i,
  "physics-sandbox": /physics|topple|stack|launch|catapult|slingshot|knock/i,
  rhythm: /rhythm|beat|music|dance|notes/i,
  survival: /survivor|survival|horde|roguelite|vampire/i,
  flyer: /fly|flight|plane|space ?ship|rings|jet/i,
  brawler: /brawl|fight|melee|punch|combo|beat.?em/i,
};

export function detectGenre(text: string): GenrePlaybook | undefined {
  const explicit = GENRES.find((g) => new RegExp(`\\b${g.id}\\b`, "i").test(text));
  if (explicit) return explicit;
  for (const [id, re] of Object.entries(KEYWORDS)) if (re.test(text)) return getGenre(id);
  return undefined;
}

export function detectStyle(text: string) {
  const explicit = STYLES.find((s) => new RegExp(`\\b${s.id}\\b`, "i").test(text));
  if (explicit) return explicit;
  const loose = STYLES.find((s) => text.toLowerCase().includes(s.name.toLowerCase()));
  return loose;
}

function clip(text: unknown, max: number): string {
  const value = typeof text === "string" ? text.replace(/\s+/g, " ").trim() : "";
  if (value.length <= max) return value;
  const cut = value.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:.]+$/, "")}…`;
}

const BRIEF_LIMITS = { title: 60, pitch: 280, loop: 280, goal: 200, challenge: 200, world: 280, style: 140, feel: 140 } as const;

export function normalizeBrief(input: unknown): GameBrief {
  const raw = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const text = Object.fromEntries(Object.entries(BRIEF_LIMITS).map(([key, max]) => [key, clip(raw[key], max)])) as Omit<GameBrief, "controls">;
  const controls = (Array.isArray(raw.controls) ? raw.controls : [])
    .map((c: { keys?: unknown; action?: unknown } | null) => ({
      keys: (Array.isArray(c?.keys) ? c.keys : []).map((k) => clip(k, 20)).filter(Boolean).slice(0, 4),
      action: clip(c?.action, 60),
    }))
    .filter((c) => c.keys.length > 0)
    .slice(0, 8);
  return { ...text, title: text.title || "Untitled game", controls };
}

export function planFromBrief(brief: GameBrief): GamePlan {
  const text = [brief.title, brief.pitch, brief.loop, brief.goal, brief.challenge, brief.world, brief.style, brief.feel].join(" \n");
  const genre = detectGenre(text);
  const style = detectStyle(brief.style) ?? detectStyle(text);
  const controls = (Array.isArray(brief.controls) ? brief.controls : [])
    .map((c) => ({ keys: (Array.isArray(c?.keys) ? c.keys : []).map((k) => clip(k, 24)).filter(Boolean).slice(0, 6), action: clip(c?.action, 60) }))
    .filter((c) => c.keys.length > 0 && c.action)
    .slice(0, 10);
  const mechanics = [...(genre?.mechanics.slice(0, 3) ?? []), clip(brief.challenge, 200)].filter(Boolean).slice(0, 12);
  return planSchema.parse({
    genre: genre?.id ?? "custom",
    style: style?.id ?? "custom",
    title: clip(brief.title, 60) || "Untitled game",
    hook: clip(brief.challenge || brief.feel || brief.pitch, 240) || "A small game with one clear twist",
    coreLoop: clip(brief.loop || genre?.loop || brief.pitch, 400) || "Play, improve, try again",
    mechanics: mechanics.length ? mechanics : ["Simple controls with one clear goal"],
    controls: controls.length ? controls : [{ keys: ["WASD"], action: "Move" }],
    camera: genre?.camera ?? "Follow camera that keeps the player and what's ahead in view.",
    physics: genre?.physics ?? "Simple overlap tests from the kit.",
    artDirection: clip(`${style?.name ?? "Custom"}: ${brief.style}. ${brief.world}`, 400),
    audio: "Kit sfx for every action; a Sequencer loop if music fits.",
    winLose: clip(brief.goal, 240) || "Win by reaching the goal; lose on running out of health or time.",
    files: (genre?.modules ?? ["src/game/world.ts (level)", "src/game/player.ts", "src/game/hud.ts", "src/main.ts"]).map((m) => {
      const [path, ...rest] = m.split(" ");
      return { path: path!, purpose: rest.join(" ").replace(/^\(|\)$/g, "") || "Game module" };
    }),
    acceptance: [...(genre?.acceptance ?? ["Player controls respond immediately", "There is a way to win or lose", "Restart works"]), "Title screen starts on any key or tap"].slice(0, 12),
  });
}

const PLANNER = `You are the planner for GameSmith, which builds small polished three.js browser games with a fixed kit.
Expand the approved brief into a build plan. Choose genre and style ids from the catalogs ("custom" only if nothing fits).
Keep it buildable in one session by one agent: 4 to 8 files under src/game/ plus src/main.ts, each under ~400 lines. Always include src/game/tunables.ts (defineTunables: the feel, difficulty, size and color values the player can tweak live). Mechanics are concrete (numbers where useful). Acceptance items are observable checks a playtester could verify.
Never generic: commit to exactly one art direction id, and write a hook: the single signature idea (twist mechanic, striking visual motif, memorable enemy) this game is remembered for. The acceptance list must include the hook, a title screen, a styled HUD, sound on actions, and game over or win with restart.

Genres:
${genreCatalog()}

Art directions:
${styleCatalog()}`;

export const TUNABLES_FILE = { path: "src/game/tunables.ts", purpose: "defineTunables: feel, difficulty, sizes and colors the player tweaks live" };

export function withTunablesFile(plan: GamePlan): GamePlan {
  if (plan.files.some((f) => /(^|\/)(tunables|config)\.ts$/.test(f.path))) return plan;
  const files = plan.files.length >= 16 ? [...plan.files.slice(0, 15), TUNABLES_FILE] : [...plan.files, TUNABLES_FILE];
  const main = files.findIndex((f) => f.path === "src/main.ts");
  if (main >= 0 && main < files.length - 1) {
    const tunables = files.pop()!;
    files.splice(main, 0, tunables);
  }
  return { ...plan, files };
}

export type PlanResult = { plan: GamePlan; source: "model" | "fallback"; usage?: SdkUsage; error?: string };

export async function expandBrief(brief: GameBrief, model: LanguageModel | null, abortSignal?: AbortSignal): Promise<PlanResult> {
  const fallback = planFromBrief(brief);
  if (!model) return { plan: withTunablesFile(fallback), source: "fallback" };
  try {
    const genre = getGenre(fallback.genre);
    const result = await generateText({
      model,
      instructions: PLANNER,
      prompt: `Brief:\n${JSON.stringify(brief, null, 1)}${genre ? `\n\nLikely playbook:\n${renderGenre(genre)}` : ""}`,
      output: Output.object({ schema: planSchema }),
      maxOutputTokens: 4_000,
      maxRetries: 2,
      abortSignal: abortSignal ?? AbortSignal.timeout(60_000),
    });
    const plan = result.output as GamePlan;
    if (!getGenre(plan.genre)) plan.genre = fallback.genre;
    if (!getStyle(plan.style)) plan.style = fallback.style;
    return { plan: withTunablesFile(plan), source: "model", usage: result.totalUsage as SdkUsage };
  } catch (error) {
    const usage = usageFromError(error);
    return { plan: withTunablesFile(fallback), source: "fallback", ...(usage ? { usage } : {}), error: (error as Error).message?.slice(0, 200) };
  }
}
