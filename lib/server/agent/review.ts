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

export async function reviewScreenshots(input: {
  model: LanguageModel;
  plan: GamePlan | null;
  screenshots: Buffer[];
  abortSignal?: AbortSignal;
}): Promise<VisualReview | null> {
  if (input.screenshots.length === 0) return null;
  try {
    const result = await generateText({
      model: input.model,
      instructions:
        `You review screenshots of a small browser game against a rubric. Score each item 1 (bad) to 5 (excellent); be strict, a generic or unfinished look scores 2. Ignore software-rendering softness.\n${Object.entries(RUBRIC).map(([k, v]) => `- ${k}: ${v}`).join("\n")}\nList the most important fixable problems (what to change, concretely).`,
      messages: [
        {
          role: "user",
          content: [
            {
              type: "text",
              text: `Art direction: ${input.plan?.artDirection ?? "not specified"}. Genre: ${input.plan?.genre ?? "unknown"}. First image: after starting; second: while playing.`,
            },
            ...input.screenshots.slice(0, 2).map((data) => ({ type: "image" as const, image: data, mediaType: "image/png" })),
          ],
        },
      ],
      output: Output.object({ schema: reviewSchema }),
      maxOutputTokens: 1_000,
      maxRetries: 1,
      abortSignal: input.abortSignal ?? AbortSignal.timeout(45_000),
    });
    const out = result.output as z.infer<typeof reviewSchema>;
    const values = Object.values(out.scores);
    const avg = values.reduce((a, b) => a + b, 0) / values.length;
    return { ...out, score: Math.round(avg * 2 * 10) / 10, usage: result.totalUsage as SdkUsage };
  } catch (error) {
    console.error("[agent] visual review failed", (error as Error).message?.slice(0, 200));
    return null;
  }
}
