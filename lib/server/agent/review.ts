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

const reviewSchema = z.object({
  score: z.number().min(1).max(10).describe("Overall visual polish, 1 to 10"),
  matchesArtDirection: z.boolean(),
  issues: z.array(z.string().max(200)).max(5).describe("Concrete, fixable visual problems, most important first"),
});

export type VisualReview = z.infer<typeof reviewSchema> & { usage?: SdkUsage };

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
        "You review screenshots of a small browser game for visual polish. Be specific and brief. Ignore that it runs on a software renderer. Flag: blank or empty-looking frames, unreadable or overlapping HUD text, default grey materials, flat lighting, palette that doesn't match the art direction, player hard to see.",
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
      maxRetries: 1,
      abortSignal: input.abortSignal ?? AbortSignal.timeout(45_000),
    });
    return { ...(result.output as z.infer<typeof reviewSchema>), usage: result.totalUsage as SdkUsage };
  } catch (error) {
    console.error("[agent] visual review failed", (error as Error).message?.slice(0, 200));
    return null;
  }
}
