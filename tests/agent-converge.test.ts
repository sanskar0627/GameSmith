import { describe, expect, it } from "vitest";

import { RunTracker, budgetFor } from "@/lib/server/agent/budget";
import { applyEdits } from "@/lib/server/agent/edits";
import { fastCheck, outline, resolveImport } from "@/lib/server/agent/fastcheck";
import { isTemplateOwned, planChecklist, renderTasks, templateChecklist, templateContext, templateOutline } from "@/lib/server/agent/template-context";
import { getTemplate } from "@/lib/server/agent/templates";
import { agentTools } from "@/lib/server/agent/tools";

import { fakeSandbox } from "./support/agent";

describe("forgiving edits", () => {
  const file = 'export const THEME = {\n  id: "rail-rush",\n  title: "Rail Rush",\n  ui: {\n    accent: "#ffcf33",\n  },\n};\n';

  it("matches when only whitespace and indentation differ, and re-indents the replacement", () => {
    const res = applyEdits(file, [{ find: 'ui: {\n  accent: "#ffcf33",\n},', replace: 'ui: {\n  accent: "#00f0ff",\n  glow: true,\n},' }]);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.content).toContain('  ui: {\n    accent: "#00f0ff",\n    glow: true,\n  },');
      expect(res.fuzzy[0]).toMatch(/whitespace/);
    }
  });

  it("strips line-number prefixes copied from a numbered read", () => {
    const res = applyEdits(file, [{ find: '   3|   title: "Rail Rush",', replace: '   3|   title: "Neon Run",' }]);
    expect(res).toMatchObject({ ok: true });
    if (res.ok) expect(res.content).toContain('  title: "Neon Run",\n');
  });

  it("unescapes double-escaped quotes and newlines", () => {
    const res = applyEdits(file, [{ find: 'id: \\"rail-rush\\",\\n  title: \\"Rail Rush\\",', replace: 'id: \\"neon\\",\\n  title: \\"Neon\\",' }]);
    expect(res).toMatchObject({ ok: true });
    if (res.ok) expect(res.content).toContain('id: "neon",\n  title: "Neon",');
  });

  it("straightens curly quotes", () => {
    const res = applyEdits(file, [{ find: "title: \u201cRail Rush\u201d,", replace: "title: \u201cNeon\u201d," }]);
    expect(res).toMatchObject({ ok: true });
    if (res.ok) expect(res.content).toContain('title: "Neon",');
  });

  it("still refuses a forgiving match that is not unique", () => {
    const twice = "const a  =  1;\nb = 2;\nconst a = 1;\n";
    expect(applyEdits(twice, [{ find: "const a = 1; ", replace: "a = 3;" }])).toMatchObject({ ok: false, reason: "ambiguous" });
  });
});

describe("fast compile guard", () => {
  const sources = () =>
    new Map([
      ["src/main.ts", 'import { start } from "./game/run";\nimport { THEME } from "./game/theme";\nstart(THEME.title);\n'],
      ["src/game/run.ts", "export function start(title: string) { return title; }\n"],
      ["src/game/theme.ts", 'export const THEME = { title: "x" };\n'],
      ["src/kit/index.ts", 'export * from "./engine";\n'],
      ["src/kit/engine.ts", "export const createGame = () => 1;\n"],
    ]);

  it("passes a consistent project", () => {
    expect(fastCheck("src/main.ts", sources()).errors).toEqual([]);
  });

  it("catches a missing module and a missing export at the edit", () => {
    const map = sources();
    map.set("src/main.ts", 'import { start, stop } from "./game/run";\nimport { neon } from "./game/neon";\nstart("a"); stop(); neon();\n');
    const errors = fastCheck("src/main.ts", map).errors.join("\n");
    expect(errors).toMatch(/"stop" from "\.\/game\/run", which doesn't export it/);
    expect(errors).toMatch(/imports "\.\/game\/neon", which doesn't exist/);
  });

  it("catches importers broken by a removed export or a deleted file", () => {
    const map = sources();
    map.set("src/game/run.ts", "export function begin() {}\n");
    expect(fastCheck("src/game/run.ts", map).errors.join("\n")).toMatch(/src\/main\.ts:1 imports "start"/);
    map.delete("src/game/theme.ts");
    expect(fastCheck("src/game/theme.ts", map).errors.join("\n")).toMatch(/which was deleted/);
  });

  it("reports syntax errors with a line", () => {
    const map = sources();
    map.set("src/game/run.ts", "export function start(title: string) {\n  return title;\n");
    expect(fastCheck("src/game/run.ts", map).errors[0]).toMatch(/src\/game\/run\.ts:\d+ syntax:/);
  });

  it("follows re-exports through the kit barrel", () => {
    const map = sources();
    map.set("src/main.ts", 'import { createGame, Nope } from "./kit";\ncreateGame();\n');
    expect(fastCheck("src/main.ts", map).errors.join("\n")).toMatch(/"Nope" from "\.\/kit"/);
    expect(resolveImport("src/game/a.ts", "../kit", (p) => p === "src/kit/index.ts")).toBe("src/kit/index.ts");
  });

  it("outlines exports and public class members", () => {
    const lines = outline("x.ts", "export class Player {\n  lane = 1;\n  private secret = 2;\n  jump(): boolean { return true; }\n}\nexport function go(a: number) { return a; }\n");
    expect(lines).toEqual(["class Player", "  lane", "  jump(): boolean", "function go(a: number)"]);
  });
});

describe("template context and checklist", () => {
  const runner = getTemplate("runner")!;

  it("puts the editable files in the instructions and outlines the rest", () => {
    const text = templateContext(runner, new Map(), true);
    expect(text).toContain("### src/game/theme.ts (current");
    expect(text).toContain("### src/game/hook.ts (current");
    expect(text).toContain('title: "Rail Rush"');
    expect(text).toContain("src/game/obstacles.ts");
    expect(text).not.toContain("const rand = Math.random;");
    expect(templateOutline(runner).length).toBeLessThan(12_000);
    expect(text.length).toBeLessThan(40_000);
  });

  it("knows which files are template-owned", () => {
    expect(isTemplateOwned(runner, "src/game/track.ts")).toBe(true);
    expect(isTemplateOwned(runner, "src/main.ts")).toBe(true);
    expect(isTemplateOwned(runner, "src/game/theme.ts")).toBe(false);
    expect(isTemplateOwned(runner, "src/game/hook.ts")).toBe(false);
    expect(isTemplateOwned(runner, "src/kit/engine.ts")).toBe(false);
  });

  it("tracks re-theme, copy and hook from the files", () => {
    const theme = runner.files.find((f) => f.path === "src/game/theme.ts")!.content;
    const files = new Map([["src/game/theme.ts", theme]]);
    expect(templateChecklist(runner, files).filter((t) => t.done)).toEqual([]);
    let changed = theme.replace('"Rail Rush"', '"Neon Run"').replace("Dodge the trains. Grab the coins.", "Dash the roofs.");
    files.set("src/game/theme.ts", changed);
    expect(templateChecklist(runner, files).find((t) => t.id === "copy")!.done).toBe(true);
    expect(templateChecklist(runner, files).find((t) => t.id === "retheme")!.done).toBe(false);
    changed = changed.replace(/#[0-9a-f]{6}/g, "#ff2bd6");
    files.set("src/game/theme.ts", changed);
    files.set("src/game/hook.ts", "export function createHook() {\n  return {\n    update() {},\n    start() {},\n  };\n}\n");
    const tasks = templateChecklist(runner, files);
    expect(tasks.filter((t) => t.done).map((t) => t.id)).toEqual(["retheme", "copy", "hook"]);
    expect(renderTasks(tasks, 1)).toMatch(/^Tasks 3\/3 \(v1 saved\)/);
  });

  it("tracks planned files for from-scratch builds", () => {
    const plan = { files: [{ path: "src/main.ts", purpose: "loop" }, { path: "src/game/level.ts", purpose: "levels" }] } as never;
    const tasks = planChecklist(plan, new Map([["src/main.ts", "x"]]), new Set(["src/main.ts"]));
    expect(tasks.map((t) => t.done)).toEqual([true, false]);
    expect(renderTasks(tasks, null)).toMatch(/Tasks 1\/2.*Next: src\/game\/level\.ts/);
  });
});

describe("step budget", () => {
  it("sizes phases per mode", () => {
    expect(budgetFor("template")).toMatchObject({ maxSteps: 32, wrapUpAt: 25 });
    expect(budgetFor("scratch").maxSteps).toBe(50);
    expect(budgetFor("edit", 10)).toMatchObject({ maxSteps: 10, wrapUpAt: 8 });
  });

  it("nudges out of the plan phase once, then wraps up at 80%", () => {
    const t = new RunTracker("template", 20, 0);
    const notes: (string | null)[] = [];
    for (let i = 0; i < 20; i++) {
      t.onStep();
      if (i === 5) t.onWrite();
      notes.push(t.notice(null));
    }
    expect(notes.filter((n) => n?.startsWith("Budget: 2 steps spent looking around"))).toHaveLength(1);
    expect(notes[15]).toMatch(/^WRAP UP: step 16 of 20/);
    expect(notes[19]).toMatch(/Call checkpoint NOW/);
    expect(t.metrics.phaseSteps.plan).toBe(6);
  });

  it("measures time to the first saved version", () => {
    const t = new RunTracker("scratch", undefined, 1000);
    t.onStep();
    t.onSaved(true, 4000);
    t.onSaved(false, 9000);
    expect(t.metrics).toMatchObject({ timeToFirstSaveMs: 3000, firstSaveStep: 1, autosaves: 1 });
    expect(t.phase).toBe("polish");
  });
});

describe("edit failure guidance", () => {
  const noCheckpoint = async () => ({ saved: false as const, problems: [], attempt: 0, note: "" });
  const exec = (tools: ReturnType<typeof agentTools>, name: "edit_file" | "read_file", input: unknown) =>
    (tools[name].execute as (i: unknown, o: unknown) => Promise<unknown>)(input, { toolCallId: "t", messages: [] });

  it("flags a repeated identical failure and hands over the whole small file on the second miss", async () => {
    const sandbox = fakeSandbox({ "src/game/theme.ts": 'export const A = "one";\n' });
    await sandbox.client.start("g");
    const failures: string[] = [];
    const tools = agentTools({ gameId: "g", sandbox: sandbox.client, checkpoint: noCheckpoint, onEditFailure: (r) => failures.push(r), fastCheck: false });
    const bad = { path: "src/game/theme.ts", edits: [{ find: 'export const B = "two";', replace: "x" }] };
    const first = await exec(tools, "edit_file", bad).catch((e: Error) => e.message);
    expect(first).toMatch(/not in the file/);
    expect(first).not.toMatch(/already sent/);
    const second = await exec(tools, "edit_file", bad).catch((e: Error) => e.message);
    expect(second).toMatch(/You already sent exactly this edit/);
    expect(second).toMatch(/Stop patching: rewrite it in one write_file call/);
    expect(second).toContain('export const A = "one";');
    expect(failures).toEqual(["not-found", "repeat"]);
  });

  it("returns an outline instead of a template-owned module once, then reads it", async () => {
    const sandbox = fakeSandbox({ "src/game/track.ts": "export class Track {}\n" });
    await sandbox.client.start("g");
    const tools = agentTools({
      gameId: "g",
      sandbox: sandbox.client,
      checkpoint: noCheckpoint,
      readGuard: (p) => (p === "src/game/track.ts" ? { note: "template-owned", outline: "class Track" } : null),
    });
    expect(await exec(tools, "read_file", { path: "src/game/track.ts" })).toMatchObject({ templateOwned: true, outline: "class Track" });
    expect(await exec(tools, "read_file", { path: "src/game/track.ts" })).toMatchObject({ content: "export class Track {}\n" });
  });

  it("reports a broken import right in the edit result", async () => {
    const sandbox = fakeSandbox({ "src/main.ts": 'import { a } from "./game/a";\na();\n', "src/game/a.ts": "export function a() {}\n" });
    await sandbox.client.start("g");
    const tools = agentTools({ gameId: "g", sandbox: sandbox.client, checkpoint: noCheckpoint });
    const out = (await exec(tools, "edit_file", { path: "src/main.ts", edits: [{ find: 'import { a } from "./game/a";', replace: 'import { a } from "./game/b";' }] })) as { compile?: { errors: string[] } };
    expect(out.compile?.errors[0]).toMatch(/imports "\.\/game\/b", which doesn't exist/);
  });
});

describe("art directions map to the kit's render pipeline", async () => {
  const { readFileSync } = await import("node:fs");
  const { STYLES, renderStyle } = await import("@/lib/server/agent/knowledge/styles");
  const { GENRES, renderGenre } = await import("@/lib/server/agent/knowledge/genres");
  const render = readFileSync("sandbox/template/files/src/kit/render.ts", "utf8");
  const grades = new Set([...render.slice(render.indexOf("export const GRADES"), render.indexOf("} satisfies Record<string, Grade>")).matchAll(/^ {2}([a-z]+): \{/gm)].map((m) => m[1]));
  const ui = readFileSync("sandbox/template/files/src/kit/ui.ts", "utf8");

  it("uses real GRADES presets and ui themes, and createPost only for the CRT look", () => {
    expect(grades.size).toBeGreaterThanOrEqual(10);
    for (const style of STYLES) {
      if (style.render.pipeline) expect(grades.has(style.render.pipeline.grade), style.id).toBe(true);
      expect(ui).toContain(`${style.render.ui}:`);
      const text = renderStyle(style);
      expect(text).toMatch(/Render: /);
      if (style.id === "retro-crt") expect(text).toContain("createPost(game");
      else expect(text, style.id).not.toContain("createPost");
    }
  });

  it("gives every genre a look that uses the pipeline", () => {
    for (const genre of GENRES) expect(renderGenre(genre), genre.id).toMatch(/createRenderPipeline/);
  });
});
