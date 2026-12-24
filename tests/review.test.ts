import { describe, expect, it } from "vitest";

import { parseReview, REVIEW_MAX_OUTPUT_TOKENS, reviewScreenshots } from "@/lib/server/agent/review";

const usage = { inputTokens: { total: 1500, noCache: 1500, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 80, text: 80, reasoning: undefined } };
const good = { scores: { readability: 4, distinctiveness: 4, polish: 3, feel: 4, completeness: 5 }, matchesArtDirection: true, issues: ["HUD overlaps the score"] };

async function reviewer(text: string, calls: { maxOutputTokens?: number; responseFormat?: unknown }[] = []) {
  const { MockLanguageModelV4 } = await import("ai/test");
  return new MockLanguageModelV4({
    doGenerate: async (options) => {
      calls.push({ maxOutputTokens: options.maxOutputTokens, responseFormat: options.responseFormat });
      return { content: [{ type: "text", text }], finishReason: { unified: "stop", raw: undefined }, usage, warnings: [] };
    },
  });
}

describe("visual review", () => {
  it("parses loose JSON from models without structured output", () => {
    expect(parseReview(`Sure!\n\`\`\`json\n${JSON.stringify(good)}\n\`\`\``)).toEqual(good);
    expect(parseReview('{"readability":"4","distinctiveness":2.6,"polish":9,"feel":0,"completeness":"3/5","issues":["a",3,""]}')).toEqual({
      scores: { readability: 4, distinctiveness: 3, polish: 5, feel: 1, completeness: 3 },
      matchesArtDirection: false,
      issues: ["a"],
    });
    expect(parseReview('{"scores":{"readability":4}}')).toBeNull();
    expect(parseReview("no json here")).toBeNull();
  });

  it("uses structured output with room for reasoning, and scores the result", async () => {
    const calls: { maxOutputTokens?: number; responseFormat?: unknown }[] = [];
    const model = await reviewer(JSON.stringify(good), calls);
    const { review, usage: used } = await reviewScreenshots({ model, plan: null, screenshots: [Buffer.from("png")] });
    expect(calls[0]).toMatchObject({ maxOutputTokens: REVIEW_MAX_OUTPUT_TOKENS, responseFormat: { type: "json" } });
    expect(review).toMatchObject({ score: 8, issues: good.issues });
    expect(used).toBeTruthy();
  });

  it("asks for plain JSON without structured output and still keeps usage when the answer is unusable", async () => {
    const calls: { maxOutputTokens?: number; responseFormat?: unknown }[] = [];
    const prose = await reviewer("It looks nice overall.", calls);
    const outcome = await reviewScreenshots({ model: prose, plan: null, screenshots: [Buffer.from("png")], structured: false });
    expect(calls[0]?.responseFormat).toBeUndefined();
    expect(outcome.review).toBeNull();
    expect(outcome.usage).toBeTruthy();

    const fenced = await reviewer(`\`\`\`json\n${JSON.stringify(good)}\n\`\`\``);
    expect((await reviewScreenshots({ model: fenced, plan: null, screenshots: [Buffer.from("png")], structured: false })).review?.score).toBe(8);
  });

  it("recovers scores from a structured call that failed to validate", async () => {
    const model = await reviewer(`Here you go: ${JSON.stringify({ ...good, issues: ["x".repeat(400)] })}`);
    const { review, usage: used } = await reviewScreenshots({ model, plan: null, screenshots: [Buffer.from("png")] });
    expect(review?.score).toBe(8);
    expect(review?.issues[0]).toHaveLength(200);
    expect(used).toBeTruthy();
  });

  it("skips models without image input", async () => {
    const calls: { maxOutputTokens?: number }[] = [];
    const model = await reviewer(JSON.stringify(good), calls);
    expect(await reviewScreenshots({ model, plan: null, screenshots: [Buffer.from("png")], vision: false })).toEqual({ review: null, usage: null });
    expect(calls).toHaveLength(0);
  });
});
