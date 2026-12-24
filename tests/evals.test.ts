import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { replayTurns, themeEdits, scriptedModel, briefTurn } from "@/lib/server/agent/evals/replay";
import { renderReport } from "@/lib/server/agent/evals/report";
import { findRegressions, groupBy, missingFromRun, overall, promptScore, visionAverage, WEIGHTS, type PromptResult, type RunSummary } from "@/lib/server/agent/evals/scoring";
import { loadSuite, parseSuite, selectPrompts } from "@/lib/server/agent/evals/suite";
import { getTemplate, selectTemplate } from "@/lib/server/agent/templates";

function result(over: Partial<PromptResult> = {}): PromptResult {
  return {
    id: "p1",
    genre: "racing",
    target: "web",
    complexity: "medium",
    template: "kart",
    mode: "replay",
    success: true,
    error: null,
    steps: 6,
    inputTokens: 7000,
    outputTokens: 800,
    costUsd: 0,
    seconds: 120,
    timeToFirstVersionSeconds: 80,
    playtest: { verdict: "pass", checks: { errors: "pass" }, problems: [] },
    vision: { readability: 4, distinctiveness: 4, polish: 4, feel: 4, completeness: 4 },
    bundleBytes: 3_000_000,
    fps: 60,
    drawCalls: 90,
    screenshot: "shots/p1.png",
    ...over,
  };
}

const summary = (results: PromptResult[], startedAt = "2026-12-25T00:00:00.000Z"): RunSummary => ({ suiteVersion: 1, startedAt, finishedAt: startedAt, mode: "replay", model: null, totalCostUsd: 0, results });

describe("eval suite", () => {
  const suite = loadSuite("scripts/evals/prompts.json");

  it("has about 30 prompts across genres, complexities and targets", () => {
    expect(suite.prompts.length).toBeGreaterThanOrEqual(28);
    expect(new Set(suite.prompts.map((p) => p.genre)).size).toBeGreaterThanOrEqual(8);
    expect(new Set(suite.prompts.map((p) => p.target))).toEqual(new Set(["web", "mobile-portrait", "mobile-landscape"]));
    expect(new Set(suite.prompts.map((p) => p.complexity))).toEqual(new Set(["simple", "medium", "complex"]));
  });

  it("the deterministic subset covers all three templates and replays every entry", () => {
    const subset = selectPrompts(suite, { deterministic: true });
    expect(new Set(subset.map((p) => p.template).filter(Boolean))).toEqual(new Set(["runner", "kart", "platformer"]));
    for (const p of subset) {
      const turns = replayTurns(p, { theme: (id) => getTemplate(id)?.files.find((f) => f.path === "src/game/theme.ts")?.content ?? null, fixtures: "tests/fixtures/games", cassette: () => { throw new Error("no cassettes in the suite yet"); } });
      expect(turns.length).toBe(2);
      expect(JSON.stringify(turns[1])).toContain("checkpoint");
    }
  });

  it("each prompt that names a template is picked for it, and the others get none", () => {
    for (const p of suite.prompts.filter((x) => x.brief)) {
      const picked = selectTemplate(p.brief!, { genre: p.genre });
      expect(picked?.id ?? null, p.id).toBe(p.template);
    }
    for (const p of suite.prompts.filter((x) => x.template)) {
      expect(selectTemplate({ title: p.id, pitch: p.prompt, loop: "" }, { genre: p.genre })?.id, p.id).toBe(p.template);
    }
  });

  it("rejects duplicate ids, replays without briefs and template replays without a template", () => {
    const base = { id: "a", prompt: "make a kart game", genre: "racing", complexity: "simple", target: "web", template: "kart" };
    expect(() => parseSuite({ version: 1, prompts: [base, base] })).toThrow(/Duplicate/);
    expect(() => parseSuite({ version: 1, prompts: [{ ...base, replay: { kind: "template", title: "X" } }] })).toThrow(/no brief/);
    const brief = { title: "X", pitch: "p", loop: "l", goal: "", challenge: "", controls: [], world: "", style: "", feel: "" };
    expect(() => parseSuite({ version: 1, prompts: [{ ...base, template: null, brief, replay: { kind: "template", title: "X" } }] })).toThrow(/names none/);
    expect(() => parseSuite({ version: 1, prompts: [{ ...base, target: "tv" }] })).toThrow();
  });

  it("filters by ids, genres, templates and limit", () => {
    expect(selectPrompts(suite, { ids: ["kart-desert"] }).map((p) => p.id)).toEqual(["kart-desert"]);
    expect(selectPrompts(suite, { genres: ["puzzle"] }).every((p) => p.genre === "puzzle")).toBe(true);
    expect(selectPrompts(suite, { templates: ["platformer"] }).every((p) => p.template === "platformer")).toBe(true);
    expect(selectPrompts(suite, { limit: 3 })).toHaveLength(3);
  });
});

describe("replay scripts", () => {
  it("re-themes a template's id, title and accent with exact edits", () => {
    const theme = getTemplate("kart")!.files.find((f) => f.path === "src/game/theme.ts")!.content;
    const edits = themeEdits(theme, 'Dune "Drift"', "#ffb347");
    expect(edits).toHaveLength(3);
    for (const e of edits) expect(theme.split(e.find).length - 1).toBe(1);
    expect(edits[0]!.replace).toContain('id: "dune-drift"');
    expect(edits[1]!.replace).toContain("title: \"Dune 'Drift'\"");
    expect(edits[2]!.replace).toBe('accent: "#ffb347"');
  });

  it("plays scripted steps in order and repeats the last one", async () => {
    const { model, calls } = scriptedModel(briefTurn({ title: "T", pitch: "p", loop: "l", goal: "", challenge: "", controls: [], world: "", style: "", feel: "" }));
    const read = async () => {
      const { stream } = await (model as unknown as { doStream: (o: unknown) => Promise<{ stream: ReadableStream }> }).doStream({});
      const out: unknown[] = [];
      for await (const c of stream as unknown as AsyncIterable<unknown>) out.push(c);
      return out;
    };
    const first = await read();
    expect(JSON.stringify(first)).toContain("propose_brief");
    await read();
    expect(calls()).toBe(2);
  });
});

describe("scoring", () => {
  it("weights add up to 100 and a perfect build scores 100", () => {
    expect(Object.values(WEIGHTS).reduce((a, b) => a + b, 0)).toBe(100);
    expect(promptScore(result({ vision: { readability: 5, distinctiveness: 5, polish: 5, feel: 5, completeness: 5 } }))).toBe(100);
  });

  it("a failed build scores 0 and weaker signals score lower", () => {
    expect(promptScore(result({ success: false }))).toBe(0);
    const good = promptScore(result());
    expect(promptScore(result({ playtest: { verdict: "warn", checks: {}, problems: [] } }))).toBeLessThan(good);
    expect(promptScore(result({ fps: 20 }))).toBeLessThan(good);
    expect(promptScore(result({ drawCalls: 260 }))).toBeLessThan(good);
    expect(promptScore(result({ mode: "real", costUsd: 0.9 }))).toBeLessThan(promptScore(result({ mode: "real", costUsd: 0.1 })));
    expect(promptScore(result({ vision: null }))).toBeLessThan(promptScore(result({ vision: { readability: 5, distinctiveness: 5, polish: 5, feel: 5, completeness: 5 } })));
  });

  it("averages the rubric", () => {
    expect(visionAverage(null)).toBeNull();
    expect(visionAverage({ readability: 5, distinctiveness: 3, polish: 4, feel: 2, completeness: 1 })).toBe(3);
  });

  it("aggregates per group", () => {
    const groups = groupBy(
      [result({ id: "a", genre: "racing" }), result({ id: "b", genre: "racing", success: false, playtest: { verdict: "fail", checks: {}, problems: [] } }), result({ id: "c", genre: "puzzle", vision: null, fps: null })],
      (r) => r.genre,
    );
    expect(groups.map((g) => g.key)).toEqual(["puzzle", "racing"]);
    const racing = groups.find((g) => g.key === "racing")!;
    expect(racing.count).toBe(2);
    expect(racing.successRate).toBe(0.5);
    expect(racing.passRate).toBe(0.5);
    expect(racing.score).toBeCloseTo(promptScore(result()) / 2, 1);
    expect(groups.find((g) => g.key === "puzzle")!.vision).toBeNull();
    expect(overall([]).count).toBe(0);
  });
});

describe("regression detection", () => {
  it("flags lost saves, worse playtests and score drops, most severe first", () => {
    const before = [result({ id: "a" }), result({ id: "b" }), result({ id: "c" })];
    const after = [
      result({ id: "a", success: false, error: "Type errors" }),
      result({ id: "b", playtest: { verdict: "fail", checks: {}, problems: ["blank"] } }),
      result({ id: "c", vision: { readability: 3, distinctiveness: 3, polish: 3, feel: 3, completeness: 3 } }),
    ];
    const found = findRegressions(before, after);
    expect(found[0]).toMatchObject({ id: "a", metric: "success", severity: "high", after: "Type errors" });
    expect(found.some((r) => r.id === "b" && r.metric === "playtest" && r.severity === "high")).toBe(true);
    expect(found.some((r) => r.id === "c" && r.metric === "vision")).toBe(true);
    expect(found.some((r) => r.id === "c" && r.metric === "score")).toBe(true);
    const sev = found.map((r) => r.severity);
    expect(sev.indexOf("high")).toBeLessThan(sev.lastIndexOf("medium") + 1);
  });

  it("flags fps, bundle, step and draw-call regressions but ignores noise", () => {
    const before = [result({ id: "a" })];
    expect(findRegressions(before, [result({ id: "a", fps: 55, bundleBytes: 3_100_000, steps: 7 })])).toEqual([]);
    const metrics = findRegressions(before, [result({ id: "a", fps: 30, bundleBytes: 4_000_000, steps: 12, drawCalls: 190 })]).map((r) => r.metric);
    expect(metrics).toEqual(expect.arrayContaining(["fps", "bundle", "steps", "drawCalls"]));
  });

  it("compares cost only between real runs and reports prompts missing from the run", () => {
    expect(findRegressions([result({ id: "a", mode: "real", costUsd: 0.1 })], [result({ id: "a", mode: "real", costUsd: 0.3 })]).map((r) => r.metric)).toContain("cost");
    expect(findRegressions([result({ id: "a", costUsd: 0 })], [result({ id: "a", costUsd: 0.3 })]).map((r) => r.metric)).not.toContain("cost");
    expect(missingFromRun([result({ id: "a" }), result({ id: "b" })], [result({ id: "a" })])).toEqual(["b"]);
  });

  it("an improvement is not a regression", () => {
    expect(findRegressions([result({ id: "a", success: false })], [result({ id: "a" })])).toEqual([]);
  });
});

describe("html report", () => {
  it("renders groups, regressions, rows and screenshots, escaping text", () => {
    const base = summary([result({ id: "a" }), result({ id: "gone" })], "2026-12-24T00:00:00.000Z");
    const run = summary([result({ id: "a", success: false, error: "<script>x</script>" }), result({ id: "b", genre: "puzzle", template: null })]);
    const html = renderReport(run, base);
    expect(html).toMatch(/^<!doctype html>/);
    expect(html).toContain("By genre");
    expect(html).toContain("By target");
    expect(html).toContain("By template");
    expect(html).toContain("Regressions vs baseline");
    expect(html).toContain("Not run this time: gone");
    expect(html).toContain('src="shots/p1.png"');
    expect(html).not.toContain("<script>x</script>");
    expect(html).toContain("&#60;script&#62;");
    const noBase = renderReport(run, null);
    expect(noBase).toContain("no baseline");
    expect(readFileSync("scripts/evals/prompts.json", "utf8")).toContain('"version": 1');
  });
});
