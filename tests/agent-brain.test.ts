import { deflateSync } from "node:zlib";

import type { ModelMessage } from "ai";
import { describe, expect, it } from "vitest";

import { getModel, MODELS } from "@/lib/ai/models";
import { compactSteps, extractiveSummary, mergeSummary, selectHistory, withCacheBreakpoint } from "@/lib/server/agent/compaction";
import { buildContext } from "@/lib/server/agent/context";
import { applyEdits, closestMatch, editPreview, sliceLines } from "@/lib/server/agent/edits";
import { renderFileMap, summarizeFile } from "@/lib/server/agent/filemap";
import { GENRES } from "@/lib/server/agent/knowledge/genres";
import { STYLES } from "@/lib/server/agent/knowledge/styles";
import { addNotes, emptyMemory, noteWrite, refreshFileMap, removeNotes } from "@/lib/server/agent/memory";
import { analyze, inputsFromControls, keysForControl, type Observation } from "@/lib/server/agent/playtest/analysis";
import { decodePng, imageDiff, imageStats } from "@/lib/server/agent/playtest/png";
import { parseTscOutput } from "@/lib/server/agent/playtest/typecheck";
import { detectGenre, normalizeBrief, planFromBrief } from "@/lib/server/agent/planner";
import { reviewPasses } from "@/lib/server/agent/review";
import { blendedPrice, canRun, routeModel } from "@/lib/server/agent/router";
import { effectiveInputTokens, emptyRunUsage, recordUsage } from "@/lib/server/agent/usage";
import { planSchema } from "@/lib/workspace/plan";
import type { ChatMessage, GameBrief } from "@/lib/workspace/types";

const spec = (id: string) => getModel(id)!;

describe("model router", () => {
  it("keeps the selected model for code", () => {
    expect(routeModel("code", spec("anthropic/claude-opus-5-6"), "credits").spec.id).toBe("anthropic/claude-opus-5-6");
  });

  it("routes helpers to a cheaper model of the same provider", () => {
    for (const task of ["plan", "summary", "review"] as const) {
      const r = routeModel(task, spec("anthropic/claude-sonnet-5-6"), "credits");
      expect(r).toMatchObject({ downgraded: true });
      expect(r.spec.id).toBe("anthropic/claude-haiku-5-5");
    }
    expect(routeModel("summary", spec("openai/gpt-6.2-sol"), "byok").spec.id).toBe("openai/gpt-6-luna");
    expect(routeModel("plan", spec("openrouter/x-ai/grok-4.7"), "credits").spec.id).toBe("openrouter/deepseek/deepseek-v4.1-flash");
  });

  it("never leaves the provider and never picks a pricier helper", () => {
    for (const selected of MODELS) {
      for (const mode of ["byok", "credits"] as const) {
        for (const task of ["plan", "summary", "review"] as const) {
          const r = routeModel(task, selected, mode);
          expect(r.spec.provider).toBe(selected.provider);
          expect(blendedPrice(r.spec)).toBeLessThanOrEqual(blendedPrice(selected));
        }
      }
    }
  });

  it("only uses credit models as helpers on credits runs", () => {
    const catalog = MODELS.map((m) => (m.id === "anthropic/claude-haiku-5-5" ? { ...m, credits: false } : m));
    const selected = catalog.find((m) => m.id === "anthropic/claude-sonnet-5-6")!;
    expect(routeModel("summary", selected, "credits", catalog).spec.id).toBe(selected.id);
    expect(routeModel("summary", selected, "byok", catalog).spec.id).toBe("anthropic/claude-haiku-5-5");
  });

  it("needs vision for reviews", () => {
    const blind = MODELS.map((m) => (m.id === "openrouter/deepseek/deepseek-v4.1-flash" ? { ...m, vision: false } : m));
    const grok = blind.find((m) => m.id === "openrouter/x-ai/grok-4.7")!;
    expect(routeModel("review", grok, "credits", blind).spec.id).toBe("openrouter/moonshotai/kimi-k3.1-pro");
    expect(routeModel("summary", grok, "credits", blind).spec.id).toBe("openrouter/deepseek/deepseek-v4.1-flash");
    const onlyBlind = blind.map((m) => ({ ...m, vision: false }));
    expect(canRun("review", onlyBlind.find((m) => m.id === grok.id)!, "credits", onlyBlind)).toBe(false);
    expect(canRun("review", spec("anthropic/claude-sonnet-5-6"), "credits")).toBe(true);
  });

  it("does not downgrade a model that is already the cheapest", () => {
    expect(routeModel("summary", spec("anthropic/claude-haiku-5-5"), "credits")).toMatchObject({ downgraded: false });
  });
});

describe("edit_file", () => {
  const file = "const a = 1;\nfunction go() {\n  return a + 1;\n}\nconst b = 2;\n";

  it("applies edits in order, all or nothing", () => {
    const ok = applyEdits(file, [
      { find: "const a = 1;", replace: "const a = 10;" },
      { find: "return a + 1;", replace: "return a + b;" },
    ]);
    expect(ok).toEqual({ ok: true, replaced: 2, fuzzy: [], content: "const a = 10;\nfunction go() {\n  return a + b;\n}\nconst b = 2;\n" });
    const bad = applyEdits(file, [{ find: "const a = 1;", replace: "x" }, { find: "nope", replace: "y" }]);
    expect(bad).toMatchObject({ ok: false, editIndex: 1 });
  });

  it("rejects ambiguous matches with line numbers unless all is set", () => {
    const res = applyEdits(file, [{ find: "const", replace: "let" }]);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toMatch(/appears 2 times \(at lines 1, 5\)/);
    expect(applyEdits(file, [{ find: "const", replace: "let", all: true }])).toMatchObject({ ok: true, replaced: 2 });
  });

  it("shows the closest text when a few characters differ", () => {
    const res = applyEdits(file, [{ find: "function go() {\n  return a + 2;\n}", replace: "x" }]);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toBe("not-found");
      expect(res.error).toMatch(/closest text is at lines 2-4/);
      expect(res.error).toContain("   3|   return a + 1;");
    }
    expect(closestMatch(file, "totally different\ntext here")).toBeNull();
  });

  it("keeps CRLF files CRLF and rejects no-op edits", () => {
    const crlf = "a\r\nb\r\nc";
    expect(applyEdits(crlf, [{ find: "a\nb", replace: "A\nB" }])).toEqual({ ok: true, replaced: 1, fuzzy: [], content: "A\r\nB\r\nc" });
    expect(applyEdits(crlf, [{ find: "a", replace: "a" }])).toMatchObject({ ok: false });
    expect(applyEdits(crlf, [])).toMatchObject({ ok: false });
  });

  it("previews edited regions with line numbers", () => {
    const content = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join("\n").replace("line 10", "CHANGED");
    expect(editPreview(content, [{ find: "line 10", replace: "CHANGED" }], 1)).toBe("   9| line 9\n  10| CHANGED\n  11| line 11");
  });

  it("slices line ranges", () => {
    expect(sliceLines("1\n2\n3\n4", 2, 3)).toEqual({ text: "2\n3", from: 2, to: 3, total: 4 });
    expect(sliceLines("1\n2", 5, 9)).toMatchObject({ from: 2, to: 2 });
  });
});

describe("file map", () => {
  it("summarizes files from their leading comment and exports", () => {
    const entry = summarizeFile("src/game/player.ts", "/**\n * The player body. Moves and jumps.\n */\nexport class Player {}\nexport function spawn() {}\n");
    expect(entry.summary).toBe("The player body.; exports Player, spawn");
    expect(entry.lines).toBe(6);
    expect(entry.hash).toHaveLength(12);
    expect(summarizeFile("src/x.ts", "export { a, b as c } from './y';").summary).toBe("exports a, c");
    expect(summarizeFile("index.html", "<title>Neon</title>").summary).toBe('HTML page "Neon"');
  });

  it("renders compactly and collapses the kit", () => {
    const text = renderFileMap({
      "src/main.ts": { hash: "h", lines: 40, summary: "Wires the game" },
      "src/kit/input.ts": { hash: "kit", lines: 0, summary: "kit" },
      "src/kit/physics.ts": { hash: "kit", lines: 0, summary: "kit" },
    });
    expect(text).toBe("- src/main.ts (40 lines): Wires the game\n- src/kit/ (2 files): the GameSmith kit, documented above. Read a kit file only to check a signature.");
  });
});

describe("project memory", () => {
  it("dedupes, caps and removes notes", () => {
    let notes = emptyMemory().notes;
    notes = addNotes(notes, "decisions", ["Use lanes", "use  LANES!", "Night theme"]);
    expect(notes.decisions).toEqual(["use LANES!", "Night theme"]);
    for (let i = 0; i < 30; i++) notes = addNotes(notes, "issues", [`issue ${i}`]);
    expect(notes.issues).toHaveLength(12);
    expect(notes.issues.at(-1)).toBe("issue 29");
    expect(removeNotes(notes, "issues", ["Issue 29"]).issues).not.toContain("issue 29");
  });

  it("refreshes the file map, reading only changed files and never the kit", async () => {
    const reads: string[] = [];
    let map = noteWrite({}, "src/main.ts", "export const a = 1;");
    map = { ...map, "src/old.ts": { hash: "x", lines: 1, summary: "gone", size: 1, mtime: 1 } };
    const { map: next, reads: n } = await refreshFileMap(
      map,
      [
        { path: "src/main.ts", size: Buffer.byteLength("export const a = 1;"), mtime: 5 },
        { path: "src/game/new.ts", size: 20, mtime: 6 },
        { path: "src/kit/input.ts", size: 900, mtime: 1 },
        { path: "package-lock.json", size: 9, mtime: 1 },
      ],
      async (path) => {
        reads.push(path);
        return "export function fresh() {}";
      },
    );
    expect(reads).toEqual(["src/game/new.ts"]);
    expect(n).toBe(1);
    expect(Object.keys(next).sort()).toEqual(["src/game/new.ts", "src/kit/input.ts", "src/main.ts"]);
    expect(next["src/main.ts"]!.mtime).toBe(5);
    expect(next["src/game/new.ts"]!.summary).toBe("exports fresh");
  });
});

const msg = (role: "user" | "assistant", text: string, i: number): ChatMessage => ({
  id: `m${i}`,
  role,
  createdAt: new Date(2026, 0, 1, 0, i).toISOString(),
  parts: [{ type: "text", text }],
});

describe("history compaction", () => {
  const thread = Array.from({ length: 20 }, (_, i) => msg(i % 2 ? "assistant" : "user", `${i % 2 ? "Done" : "Please change"} ${"x".repeat(2000)} #${i}`, i));

  it("replays recent turns within budget, starting at a user turn", () => {
    const w = selectHistory(thread, 0, 3000);
    expect(w.recent.length).toBeGreaterThanOrEqual(4);
    expect(w.recent[0]!.role).toBe("user");
    expect(w.toSummarize.length + w.recent.length).toBe(20);
    expect(w.summarizedCount).toBe(20 - w.recent.length);
  });

  it("summarizes each message once", () => {
    const first = selectHistory(thread.slice(0, 12), 0, 3000);
    const second = selectHistory(thread, first.summarizedCount, 3000);
    expect(second.toSummarize[0]!.id).toBe(thread[first.summarizedCount]!.id);
    expect(selectHistory(thread.slice(0, 3), 0).recent).toHaveLength(3);
  });

  it("extracts a bounded summary", () => {
    const s = extractiveSummary([
      msg("user", "Make it a racing game", 1),
      { ...msg("assistant", "Sure. It is fast now.", 2), parts: [{ type: "text", text: "Sure. It is fast now." }, { type: "checkpoint", version: 2, label: "Faster" }] },
    ]);
    expect(s).toBe("- Player: Make it a racing game\n- Saved v2: Faster\n- Smith: Sure.");
    const merged = mergeSummary("x".repeat(100), "- new line", 50);
    expect(merged).toBe("- new line");
  });

  const step = (n: number): ModelMessage[] => [
    { role: "assistant", content: [{ type: "tool-call", toolCallId: `c${n}`, toolName: "write_file", input: { path: `f${n}.ts`, content: "line\n".repeat(400) } }] },
    { role: "tool", content: [{ type: "tool-result", toolCallId: `c${n}`, toolName: "write_file", output: { type: "json", value: { path: `f${n}.ts` } } }] },
  ];

  it("elides old bulky payloads in chunks, keeping recent steps verbatim", () => {
    const initial: ModelMessage[] = [{ role: "user", content: "build" }];
    const messages = [...initial, ...Array.from({ length: 8 }, (_, i) => step(i)).flat()];
    expect(compactSteps(messages, 1, 3)).toBe(messages);
    const at7 = compactSteps(messages, 1, 7);
    const at8 = compactSteps(messages, 1, 8);
    expect(JSON.stringify(at7)).toBe(JSON.stringify(at8));
    const input = (m: ModelMessage) => ((m.content as { input: { content: string } }[])[0]!.input.content);
    expect(input(at7[1]!)).toMatch(/^\[401 lines written earlier/);
    expect(input(at7[7]!)).toMatch(/^\[401 lines/);
    expect(input(at7[9]!)).toBe("line\n".repeat(400));
    expect(JSON.stringify(at7).length).toBeLessThan(JSON.stringify(messages).length * 0.6);
  });

  it("keeps reads of unchanged files and drops reads that went stale", () => {
    const read = (n: number, path: string): ModelMessage[] => [
      { role: "assistant", content: [{ type: "tool-call", toolCallId: `r${n}`, toolName: "read_file", input: { path } }] },
      { role: "tool", content: [{ type: "tool-result", toolCallId: `r${n}`, toolName: "read_file", output: { type: "json", value: { path, hash: "h", content: "x\n".repeat(400) } } }] },
    ];
    const edit: ModelMessage[] = [
      { role: "assistant", content: [{ type: "tool-call", toolCallId: "e", toolName: "edit_file", input: { path: "a.ts", edits: [] } }] },
      { role: "tool", content: [{ type: "tool-result", toolCallId: "e", toolName: "edit_file", output: { type: "json", value: { path: "a.ts" } } }] },
    ];
    const messages: ModelMessage[] = [{ role: "user", content: "go" }, ...read(1, "a.ts"), ...read(2, "b.ts"), ...edit, ...step(3), ...step(4), ...step(5), ...step(6), ...step(7)];
    const out = compactSteps(messages, 1, 8);
    const result = (m: ModelMessage) => JSON.stringify(m.content);
    expect(result(out[2]!)).toMatch(/the file changed since/);
    expect(result(out[4]!)).not.toMatch(/changed since/);
    expect(result(out[4]!).length).toBeGreaterThan(700);
  });

  it("marks only the last message as a cache breakpoint", () => {
    const out = withCacheBreakpoint([{ role: "user", content: "a" }, { role: "user", content: "b" }]);
    expect(out[0]!.providerOptions).toBeUndefined();
    expect(out[1]!.providerOptions).toEqual({ anthropic: { cacheControl: { type: "ephemeral" } } });
    const again = withCacheBreakpoint([...out, { role: "user", content: "c" }]);
    expect(again.map((m) => m.providerOptions)).toEqual([undefined, undefined, { anthropic: { cacheControl: { type: "ephemeral" } } }]);
  });
});

describe("usage", () => {
  const sonnet = spec("anthropic/claude-sonnet-5-6");
  const haiku = spec("anthropic/claude-haiku-5-5");

  it("records usage per model and task and prices cache reads and writes", () => {
    const run = emptyRunUsage();
    recordUsage(run, sonnet.id, "code", { inputTokens: 10_000, outputTokens: 1000, inputTokenDetails: { cacheReadTokens: 8000, cacheWriteTokens: 1000 } });
    recordUsage(run, haiku.id, "summary", { inputTokens: 3000, outputTokens: 300 });
    expect(run.total).toMatchObject({ calls: 2, inputTokens: 13_000, cacheReadTokens: 8000, outputTokens: 1300 });
    expect(run.byTask).toEqual({ code: 1, summary: 1 });
    expect(effectiveInputTokens(sonnet, run.byModel[sonnet.id]!)).toBe(1000 + 800 + 1250);
  });
});

const baseObservation: Observation = {
  loaded: true,
  pageErrors: [],
  consoleErrors: [],
  runtimeErrors: [],
  failedRequests: [],
  blockedRequests: [],
  hasCanvas: true,
  rafFrames: 90,
  frameMs: { median: 16.7, p95: 22 },
  screen: { mean: 90, stddev: 40, distinctColors: 300 },
  idleDiff: 0.01,
  inputDiff: 0.2,
  inputsTried: ["KeyW", "Space"],
  before: { state: "title", score: 0 },
  after: { state: "playing", score: 0 },
  typecheck: { ok: true, errors: [] },
  softwareGL: false,
};

describe("playtest analysis", () => {
  it("passes a healthy game", () => {
    const r = analyze(baseObservation);
    expect(r.verdict).toBe("pass");
    expect(r.problems).toEqual([]);
    expect(r.checks.map((c) => c.id)).toEqual(["types", "errors", "canvas", "fps", "input"]);
  });

  it("fails on crashes, type errors, blank screens and network use", () => {
    const r = analyze({
      ...baseObservation,
      pageErrors: ["TypeError: x is undefined"],
      typecheck: { ok: false, errors: ["src/main.ts:3:1 TS2304 Cannot find name 'foo'."] },
      screen: { mean: 0, stddev: 0, distinctColors: 1 },
      blockedRequests: ["https://cdn.example.com/three.js"],
    });
    expect(r.verdict).toBe("fail");
    expect(r.problems[0]).toMatch(/TypeScript errors/);
    expect(r.problems.join("\n")).toMatch(/Runtime error/);
    expect(r.problems.join("\n")).toMatch(/blank/);
    expect(r.problems.join("\n")).toMatch(/no network/);
  });

  it("ignores console noise but fails on real console errors", () => {
    expect(analyze({ ...baseObservation, consoleErrors: ["Failed to load resource: favicon.ico 404"] }).verdict).toBe("pass");
    expect(analyze({ ...baseObservation, consoleErrors: ["Uncaught ReferenceError: score is not defined"] }).verdict).toBe("fail");
  });

  it("warns when controls do nothing and fails when stuck on the title", () => {
    expect(analyze({ ...baseObservation, inputDiff: 0.01, idleDiff: 0.01, before: { state: "playing", score: 0 }, after: { state: "playing", score: 0 } }).verdict).toBe("warn");
    expect(analyze({ ...baseObservation, after: { state: "title" } }).checks.find((c) => c.id === "input")!.state).toBe("fail");
    expect(analyze({ ...baseObservation, inputDiff: 0.001, before: { state: "playing", score: 0 }, after: { state: "playing", score: 5 } }).verdict).toBe("pass");
  });

  it("requires a title screen, a HUD and sound", () => {
    const complete = analyze({ ...baseObservation, boot: { state: "title", overlayChars: 40 }, hudChars: 12, audioContexts: 1 });
    expect(complete.verdict).toBe("pass");
    const bare = analyze({ ...baseObservation, boot: { state: null, overlayChars: 0 }, hudChars: 0, audioContexts: 0 });
    expect(bare.verdict).toBe("fail");
    expect(bare.checks.filter((c) => c.state === "fail").map((c) => c.id)).toEqual(["title", "hud", "audio"]);
    expect(analyze({ ...baseObservation, boot: { state: null, overlayChars: 30 } }).checks.find((c) => c.id === "title")!.state).toBe("pass");
  });

  it("holds the visual review to the rubric", () => {
    const good = { readability: 4, distinctiveness: 4, polish: 3, feel: 4, completeness: 4 };
    expect(reviewPasses({ scores: good })).toBe(true);
    expect(reviewPasses({ scores: { ...good, distinctiveness: 2 } })).toBe(false);
    expect(reviewPasses({ scores: { readability: 3, distinctiveness: 3, polish: 3, feel: 3, completeness: 4 } })).toBe(false);
  });

  it("is lenient on frame time with software rendering", () => {
    expect(analyze({ ...baseObservation, frameMs: { median: 60, p95: 90 }, softwareGL: true }).verdict).toBe("pass");
    expect(analyze({ ...baseObservation, frameMs: { median: 60, p95: 90 }, softwareGL: false }).verdict).toBe("warn");
  });

  it("stops at a page that never loaded", () => {
    const r = analyze({ ...baseObservation, loaded: false, loadError: "net::ERR_CONNECTION_REFUSED" });
    expect(r.verdict).toBe("fail");
    expect(r.checks.map((c) => c.id)).toEqual(["types", "load"]);
  });

  it("maps plan controls to keys", () => {
    expect(keysForControl("WASD")).toEqual(["KeyW", "KeyD"]);
    expect(keysForControl("Space")).toEqual(["Space"]);
    expect(keysForControl("Mouse")).toEqual(["pointer"]);
    expect(keysForControl("J")).toEqual(["KeyJ"]);
    expect(
      inputsFromControls([
        { keys: ["WASD", "Arrows"], action: "Move" },
        { keys: ["Space"], action: "Jump" },
        { keys: ["R"], action: "Restart" },
        { keys: ["Esc"], action: "Pause" },
      ]),
    ).toEqual(["KeyW", "KeyD", "ArrowUp", "ArrowRight", "Space"]);
    expect(inputsFromControls(undefined)).toContain("pointer");
  });

  it("parses tsc output", () => {
    expect(parseTscOutput("src/main.ts(3,7): error TS2322: Type 'string' is not assignable to type 'number'.\nnoise")).toEqual([
      "src/main.ts:3:7 TS2322 Type 'string' is not assignable to type 'number'.",
    ]);
  });
});

function encodePng(width: number, height: number, pixel: (x: number, y: number) => [number, number, number]): Buffer {
  const rows: number[] = [];
  const prev = new Uint8Array(width * 3);
  for (let y = 0; y < height; y++) {
    const filter = y % 5;
    const line = new Uint8Array(width * 3);
    for (let x = 0; x < width; x++) line.set(pixel(x, y), x * 3);
    rows.push(filter);
    for (let i = 0; i < line.length; i++) {
      const a = i >= 3 ? line[i - 3]! : 0;
      const b = prev[i]!;
      const c = i >= 3 ? prev[i - 3]! : 0;
      const p = a + b - c;
      const paeth = Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c) ? a : Math.abs(p - b) <= Math.abs(p - c) ? b : c;
      const pred = [0, a, b, (a + b) >> 1, paeth][filter]!;
      rows.push((line[i]! - pred) & 255);
    }
    prev.set(line);
  }
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    return Buffer.concat([len, Buffer.from(type), data, Buffer.alloc(4)]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(Buffer.from(rows))), chunk("IEND", Buffer.alloc(0))]);
}

describe("png", () => {
  it("decodes every filter type and measures frames", () => {
    const gradient = encodePng(16, 10, (x, y) => [x * 15, y * 25, (x * y) % 256]);
    const img = decodePng(gradient);
    expect(img.width).toBe(16);
    expect(Array.from(img.data.subarray((3 * 16 + 5) * 4, (3 * 16 + 5) * 4 + 4))).toEqual([75, 75, 15, 255]);
    const flat = decodePng(encodePng(16, 10, () => [20, 20, 20]));
    expect(imageStats(flat, 1).distinctColors).toBe(1);
    expect(imageStats(flat, 1).stddev).toBeCloseTo(0, 3);
    expect(imageStats(img, 1).distinctColors).toBeGreaterThan(50);
    expect(imageDiff(img, img, 24, 1)).toBe(0);
    expect(imageDiff(img, flat, 24, 1)).toBeGreaterThan(0.5);
  });
});

const brief: GameBrief = {
  title: "Neon Drift",
  pitch: "Drift a glowing car around a night track.",
  loop: "Race three laps and beat the clock.",
  goal: "Finish three laps under 90 seconds",
  challenge: "Tight hairpins",
  controls: [{ keys: ["WASD"], action: "Drive" }, { keys: ["Space"], action: "Drift" }],
  world: "A neon city track",
  style: "neon-synthwave: chrome and magenta",
  feel: "Fast and slidey",
};

describe("planning", () => {
  it("builds a valid plan from a brief without a model", () => {
    const plan = planFromBrief(brief);
    expect(planSchema.safeParse(plan).success).toBe(true);
    expect(plan).toMatchObject({ genre: "racing", style: "neon-synthwave", title: "Neon Drift" });
    expect(plan.files.map((f) => f.path)).toContain("src/game/car.ts");
    expect(plan.acceptance).toContain("Title screen starts on any key or tap");
    expect(detectGenre("a sokoban style box pusher")?.id).toBe("puzzle");
    expect(detectGenre("something odd")).toBeUndefined();
  });

  it("still plans when a model's brief runs past the field limits", () => {
    const long = "Runaway sleds close in fast and low, log walls block one or two lanes, and icicle beams overhead force a slide, all at a speed that keeps rising until the spawn gaps tighten and the sleds come in packs of three.";
    const plan = planFromBrief({
      ...brief,
      title: "T".repeat(90),
      challenge: long,
      goal: "",
      controls: [
        { keys: ["R", "Esc"], action: "Restart / pause. M mutes. Touch: tap a side to swap lanes, swipe up to hop, swipe down to slide" },
        { keys: [""], action: "Nothing" },
        { keys: ["Q"], action: "" },
      ],
    });
    expect(planSchema.safeParse(plan).success).toBe(true);
    expect(plan.title.length).toBeLessThanOrEqual(60);
    expect(plan.controls).toHaveLength(1);
    expect(plan.controls[0]!.action.length).toBeLessThanOrEqual(60);
    expect(plan.controls[0]!.action.endsWith("…")).toBe(true);
    expect(plan.mechanics.every((m) => m.length <= 200)).toBe(true);
    expect(planFromBrief({ ...brief, title: "", pitch: "", loop: "", challenge: "", feel: "", controls: [] }).controls).toEqual([{ keys: ["WASD"], action: "Move" }]);
  });

  it("clips a model's brief to the card's limits before it is shown or stored", () => {
    const shown = normalizeBrief({
      ...brief,
      title: "  ",
      pitch: "P ".repeat(400),
      style: 42,
      controls: [{ keys: ["ArrowLeft", "ArrowRight", "A", "D", "Q", "E"], action: "Steer ".repeat(30) }, { keys: [], action: "Nothing" }, null],
    });
    expect(shown.title).toBe("Untitled game");
    expect(shown.pitch.length).toBeLessThanOrEqual(280);
    expect(shown.pitch.endsWith("…")).toBe(true);
    expect(shown.style).toBe("");
    expect(shown.controls).toHaveLength(1);
    expect(shown.controls[0]!.keys).toHaveLength(4);
    expect(shown.controls[0]!.action.length).toBeLessThanOrEqual(60);
    expect(normalizeBrief(brief)).toEqual(brief);
  });

  it("injects only the chosen playbook and style into the context", () => {
    const memory = { ...emptyMemory(), plan: planFromBrief(brief), notes: { decisions: ["Night only"], issues: [], preferences: ["Hard mode"] } };
    const ctx = buildContext({ title: "Neon Drift", pitch: "x", memory, version: 2 });
    expect(ctx).toContain("Genre playbook: Arcade racer");
    expect(ctx).toContain("Art direction: Neon synthwave");
    expect(ctx).not.toContain("Genre playbook: 3D platformer");
    expect(ctx).toContain("v2 is live");
    expect(ctx).toContain("- Hard mode");
    expect(buildContext({ title: "x", pitch: "", memory: emptyMemory(), version: 0 })).toContain("None yet");
  });

  it("has complete knowledge entries", () => {
    expect(new Set(GENRES.map((g) => g.id)).size).toBe(GENRES.length);
    expect(GENRES.length).toBeGreaterThanOrEqual(10);
    expect(STYLES.length).toBeGreaterThanOrEqual(10);
    for (const s of STYLES) for (const hex of Object.values(s.palette)) expect(hex).toMatch(/^#[0-9a-f]{6}$/);
    for (const g of GENRES) expect(g.acceptance.length).toBeGreaterThanOrEqual(3);
  });
});
