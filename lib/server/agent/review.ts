import "server-only";

import { generateText, Output, type LanguageModel } from "ai";
import { z } from "zod";

import type { GamePlan } from "@/lib/workspace/plan";

import type { SdkUsage } from "./usage";

/**
 * Visual quality review: a vision model looks at two playtest screenshots
 * and the plan's art direction and reports concrete visual problems (blank
 * areas, unreadable HUD, generic grey look, wrong palette). Advisory: its
 * findings go to the agent as suggestions, never block a save on their own.
 */

/** The written rubric every build is held to (1 = bad, 5 = excellent). */
export const RUBRIC = {
  readability: "Player, goal and threats are easy to see; HUD text is legible, inside the screen, not overlapping.",
  distinctiveness: "Looks like THIS game: the art direction's palette and materials, a visible signature idea; not grey boxes, not a generic template.",
  polish: "Lighting with depth, styled HUD typography (not default white Arial), nothing broken or placeholder-looking.",
  feel: "Visible feedback and motion: particles, trails, squash, glow, camera framing that follows the action.",
  completeness: "Reads as a finished game: title or HUD present, a clear objective, a believable world rather than an empty test scene.",
} as const;

const score = z.number().int().min(1).max(5);
const reviewSchema = z.object({
  scores: z.object({ readability: score, distinctiveness: score, polish: score, feel: score, completeness: score }),
  matchesArtDirection: z.boolean(),
  issues: z.array(z.string().max(200)).max(5).describe("Concrete, fixable visual problems, most important first"),
});

export type VisualReview = z.infer<typeof reviewSchema> & { score: number; usage?: SdkUsage };

/** Passing bar: no rubric item below 3 and an average of at least 3.5. Pure. */
export function reviewPasses(review: Pick<VisualReview, "scores">): boolean {
  const values = Object.values(review.scores);
  return Math.min(...values) >= 3 && values.reduce((a, b) => a + b, 0) / values.length >= 3.5;
}

export const REVIEW_MAX_OUTPUT_TOKENS = 4_000;
export const REVIEW_TIMEOUT_MS = 90_000;

const RUBRIC_KEYS = Object.keys(RUBRIC) as (keyof typeof RUBRIC)[];

function toScore(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number.parseFloat(value) : Number.NaN;
  if (!Number.isFinite(n)) return null;
  return Math.min(5, Math.max(1, Math.round(n)));
}

function jsonObjectIn(text: string): unknown {
  const unfenced = text.replace(/```(?:json)?/gi, "");
  const start = unfenced.indexOf("{");
  const end = unfenced.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(unfenced.slice(start, end + 1));
  } catch {
    return null;
  }
}

export function parseReview(text: string): z.infer<typeof reviewSchema> | null {
  const raw = jsonObjectIn(text) as { scores?: Record<string, unknown>; matchesArtDirection?: unknown; issues?: unknown } | null;
  if (!raw || typeof raw !== "object") return null;
  const source = raw.scores && typeof raw.scores === "object" ? raw.scores : (raw as Record<string, unknown>);
  const scores = {} as z.infer<typeof reviewSchema>["scores"];
  for (const key of RUBRIC_KEYS) {
    const value = toScore(source[key]);
    if (value === null) return null;
    scores[key] = value;
  }
  const issues = Array.isArray(raw.issues)
    ? raw.issues.filter((i): i is string => typeof i === "string" && i.trim().length > 0).slice(0, 5).map((i) => i.trim().slice(0, 200))
    : [];
  return { scores, matchesArtDirection: raw.matchesArtDirection === true || raw.matchesArtDirection === "true", issues };
}

export type ReviewOutcome = { review: VisualReview | null; usage: SdkUsage | null };

function usageOf(error: unknown): SdkUsage | null {
  const usage = (error as { usage?: unknown } | null)?.usage;
  return usage && typeof usage === "object" ? (usage as SdkUsage) : null;
}

function textOf(error: unknown): string {
  const text = (error as { text?: unknown } | null)?.text;
  return typeof text === "string" ? text : "";
}

function scored(out: z.infer<typeof reviewSchema>, usage: SdkUsage | null): VisualReview {
  const values = Object.values(out.scores);
  const avg = values.reduce((a, b) => a + b, 0) / values.length;
  return { ...out, score: Math.round(avg * 2 * 10) / 10, ...(usage ? { usage } : {}) };
}

export async function reviewScreenshots(input: {
  model: LanguageModel;
  plan: GamePlan | null;
  screenshots: Buffer[];
  abortSignal?: AbortSignal;
  structured?: boolean;
  vision?: boolean;
}): Promise<ReviewOutcome> {
  if (input.screenshots.length === 0 || input.vision === false) return { review: null, usage: null };
  const structured = input.structured !== false;
  const instructions =
    `You review screenshots of a small browser game against a rubric. Score each item 1 (bad) to 5 (excellent); be strict, a generic or unfinished look scores 2. Ignore software-rendering softness.\n${RUBRIC_KEYS.map((k) => `- ${k}: ${RUBRIC[k]}`).join("\n")}\nList the most important fixable problems (what to change, concretely).` +
    (structured
      ? ""
      : `\nAnswer with one JSON object only, no prose: {"scores":{${RUBRIC_KEYS.map((k) => `"${k}":1-5`).join(",")}},"matchesArtDirection":true|false,"issues":["..."]}`);
  const messages = [
    {
      role: "user" as const,
      content: [
        {
          type: "text" as const,
          text: `Art direction: ${input.plan?.artDirection ?? "not specified"}. Genre: ${input.plan?.genre ?? "unknown"}. First image: after starting; second: while playing.`,
        },
        ...input.screenshots.slice(0, 2).map((data) => ({ type: "file" as const, data, mediaType: "image/png" })),
      ],
    },
  ];
  const abortSignal = input.abortSignal ? AbortSignal.any([input.abortSignal, AbortSignal.timeout(REVIEW_TIMEOUT_MS)]) : AbortSignal.timeout(REVIEW_TIMEOUT_MS);
  try {
    if (structured) {
      const result = await generateText({
        model: input.model,
        instructions,
        messages,
        output: Output.object({ schema: reviewSchema }),
        maxOutputTokens: REVIEW_MAX_OUTPUT_TOKENS,
        maxRetries: 1,
        abortSignal,
      });
      const usage = result.totalUsage as SdkUsage;
      const out = (result.output as z.infer<typeof reviewSchema> | undefined) ?? parseReview(result.text);
      return { review: out ? scored(out, usage) : null, usage };
    }
    const result = await generateText({ model: input.model, instructions, messages, maxOutputTokens: REVIEW_MAX_OUTPUT_TOKENS, maxRetries: 1, abortSignal });
    const usage = result.totalUsage as SdkUsage;
    const out = parseReview(result.text);
    if (!out) console.warn("[agent] visual review returned no usable scores");
    return { review: out ? scored(out, usage) : null, usage };
  } catch (error) {
    const usage = usageOf(error);
    const out = parseReview(textOf(error));
    if (out) return { review: scored(out, usage), usage };
    console.error("[agent] visual review failed", (error as Error).message?.slice(0, 200));
    return { review: null, usage };
  }
}
