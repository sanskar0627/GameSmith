import { readFileSync, statSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { searchAssets, type AssetEntry } from "@/lib/server/agent/assets-tool";
import { applyTemplate, getTemplate, planForTemplate, readTemplates, selectTemplate, templateInstructions, workspaceTemplate } from "@/lib/server/agent/templates";
import { planFromBrief } from "@/lib/server/agent/planner";
import bundled from "@/lib/server/agent/templates.generated.json";
import type { SandboxClient } from "@/lib/server/sandbox/client";

const LIBRARY = "sandbox/template/assets/library";
type Full = { packs: { id: string; license: string; licenseEvidence: string; page: string; sourceSha256: string }[]; assets: (AssetEntry & { file: string; thumb: string })[] };
const full = JSON.parse(readFileSync(`${LIBRARY}/manifest.json`, "utf8")) as Full;
const lean = JSON.parse(readFileSync("lib/server/agent/assets-manifest.json", "utf8")) as { assets: AssetEntry[] };

describe("asset library manifest", () => {
  it("is CC0 with recorded evidence and its files exist", () => {
    expect(full.packs.length).toBeGreaterThan(10);
    for (const p of full.packs) {
      expect(p.license).toBe("CC0-1.0");
      expect(p.licenseEvidence).toMatch(/CC0|Creative Commons Zero|public domain/i);
      expect(p.page).toMatch(/^https:\/\//);
      expect(p.sourceSha256).toMatch(/^[0-9a-f]{64}$/);
    }
    for (const a of full.assets.filter((_, i) => i % 50 === 0)) {
      expect(statSync(`${LIBRARY}/${a.file}`).size).toBe(a.bytes);
      expect(statSync(`${LIBRARY}/${a.thumb}`).isFile()).toBe(true);
    }
    const total = full.assets.reduce((n, a) => n + a.bytes, 0);
    expect(total).toBeLessThan(400 * 1024 * 1024);
  });

  it("the app's lean copy matches the library", () => {
    expect(lean.assets.map((a) => a.id)).toEqual(full.assets.map((a) => a.id));
    expect(new Set(full.assets.map((a) => a.id)).size).toBe(full.assets.length);
  });

  it("finds rigged characters with the clips a runner needs", () => {
    const chars = searchAssets({ query: "character run jump", animated: true, limit: 30 });
    expect(chars.length).toBeGreaterThan(5);
    const casual = lean.assets.find((a) => a.id === "quaternius-characters/casual-female")!;
    expect(casual.skinned).toBe(true);
    for (const clip of ["Run", "Jump", "Roll", "Death", "Idle"]) expect(casual.animations).toContain(clip);
  });

  it("ranks name matches first and filters by category", () => {
    expect(searchAssets({ query: "subway train" })[0]!.id).toMatch(/subway/);
    expect(searchAssets({ query: "gold coin" })[0]!.id).toBe("kenney-platformer/coin-gold");
    const cats = searchAssets({ query: "cat", animated: true });
    expect(cats.some((r) => r.id === "kenney-cube-pets/animal-cat")).toBe(true);
    for (const r of searchAssets({ query: "tree", category: "nature", limit: 30 })) expect(r.category).toBe("nature");
    expect(searchAssets({ query: "zzzz qqqq" })).toEqual([]);
  });
});

describe("genre templates", () => {
  it("the bundled copy is current (run scripts/brain/templates-bundle.mts after editing a template)", () => {
    const fresh = readTemplates("sandbox/template/files");
    expect(fresh.templates.map((t) => t.version)).toEqual((bundled as typeof fresh).templates.map((t) => t.version));
  });

  it("every model id the runner theme names exists in the library", () => {
    const runner = getTemplate("runner")!;
    const theme = runner.files.find((f) => f.path === "src/game/theme.ts")!.content;
    const ids = new Set(full.assets.map((a) => a.id));
    const used = [...theme.matchAll(/"((?:kenney|quaternius)-[a-z-]+\/[a-z0-9-]+)"/g)].map((m) => m[1]!);
    expect(used.length).toBeGreaterThan(15);
    for (const id of used) expect(ids.has(id), id).toBe(true);
  });

  it("picks the runner for runner ideas and nothing for others", () => {
    const brief = (title: string, pitch: string, loop = "") => ({ title, pitch, loop });
    expect(selectTemplate(brief("Neon Rooftops", "A Subway Surfers style game on rooftops with a robot cat"), null)?.id).toBe("runner");
    expect(selectTemplate(brief("Jungle Dash", "Temple run in a jungle"), null)?.id).toBe("runner");
    expect(selectTemplate(null, { genre: "endless-runner" })?.id).toBe("runner");
    expect(selectTemplate(brief("Block Push", "A sokoban puzzle about boxes"), { genre: "puzzle" })).toBeNull();
    expect(selectTemplate(brief("Kart Cup", "Race karts around a lap"), { genre: "racing" })).toBeNull();
  });

  it("copies the template into a workspace and adapts the plan", async () => {
    const written = new Map<string, string>();
    const sandbox = { writeFile: async (_g: string, path: string, bytes: Uint8Array) => void written.set(path, new TextDecoder().decode(bytes)) } as unknown as SandboxClient;
    const runner = getTemplate("runner")!;
    const files = await applyTemplate(sandbox, "game-1", runner);
    for (const path of ["src/main.ts", "src/game/theme.ts", "src/game/config.ts", "vite.config.ts", "TEMPLATE.md"]) expect(files).toContain(path);
    expect(written.get("vite.config.ts")).toContain("gamesmith-assets");
    expect(workspaceTemplate(written.keys())?.id).toBe("runner");
    expect(workspaceTemplate(["src/main.ts"])).toBeNull();

    const plan = planForTemplate(
      planFromBrief({ title: "Rail Rush", pitch: "Endless runner", loop: "endless-runner", goal: "", challenge: "", controls: [], world: "", style: "", feel: "" }),
      runner,
    );
    expect(plan.files.map((f) => f.path)).toContain("src/game/theme.ts");
    expect(templateInstructions(runner, true)).toMatch(/Do NOT rewrite it/);
  });
});
