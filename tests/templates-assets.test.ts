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

  it.each([
    ["runner", "src/game/theme.ts", 15],
    ["kart", "src/game/theme.ts", 15],
    ["platformer", "src/game/theme.ts", 20],
  ])("every model id the %s template names exists in the library", (id, path, min) => {
    const template = getTemplate(id)!;
    const theme = template.files.find((f) => f.path === path)!.content;
    const ids = new Set(full.assets.map((a) => a.id));
    const used = [...theme.matchAll(/"((?:kenney|quaternius)-[a-z-]+\/[a-z0-9-]+)"/g)].map((m) => m[1]!);
    expect(used.length).toBeGreaterThan(min);
    for (const model of used) expect(ids.has(model), model).toBe(true);
  });

  it("platformer heroes and enemies have the clips the template plays", () => {
    const template = getTemplate("platformer")!;
    const theme = template.files.find((f) => f.path === "src/game/theme.ts")!.content;
    const skins = [...theme.matchAll(/model: "(kenney-platformer\/character-[a-z]+)"/g)].map((m) => m[1]!);
    expect(skins.length).toBeGreaterThanOrEqual(3);
    for (const id of skins) {
      const entry = lean.assets.find((a) => a.id === id)!;
      for (const clip of ["idle", "walk", "sprint", "jump", "fall", "crouch", "die", "emote-yes"]) expect(entry.animations, `${id} ${clip}`).toContain(clip);
    }
    const slime = lean.assets.find((a) => a.id === "quaternius-monsters/slime")!;
    expect(slime.animations).toEqual(expect.arrayContaining(["Slime_Walk", "Slime_Death"]));
  });

  it("template files carry no code comments", () => {
    for (const id of ["kart", "platformer"]) {
      for (const file of getTemplate(id)!.files.filter((f) => f.path.endsWith(".ts") && f.path.startsWith("src/"))) {
        expect(file.content, `${id}/${file.path}`).not.toMatch(/^\s*\/\/(?! eslint-)|\/\*\*|^\s*\/\*(?!#__PURE__)/m);
      }
    }
  });

  it("picks a template by keywords first, then by the plan's genre, and respects exclusions", () => {
    const brief = (title: string, pitch: string, loop = "") => ({ title, pitch, loop });
    expect(selectTemplate(brief("Neon Rooftops", "A Subway Surfers style game on rooftops with a robot cat"), null)?.id).toBe("runner");
    expect(selectTemplate(brief("Jungle Dash", "Temple run in a jungle"), null)?.id).toBe("runner");
    expect(selectTemplate(null, { genre: "endless-runner" })?.id).toBe("runner");
    expect(selectTemplate(brief("Block Push", "A sokoban puzzle about boxes"), { genre: "puzzle" })).toBeNull();
    expect(selectTemplate(brief("Kart Cup", "Race karts around a lap"), { genre: "racing" })?.id).toBe("kart");
    expect(selectTemplate(brief("Desert Drift", "Mario Kart on sand dunes"), null)?.id).toBe("kart");
    expect(selectTemplate(brief("Grid Racer", "A top-down racing game"), { genre: "racing" })).toBeNull();
    expect(selectTemplate(brief("Sky Hop", "A 3D platformer with floating islands and stars to collect"), null)?.id).toBe("platformer");
    expect(selectTemplate(brief("Cloud Jump", "Hop between clouds"), { genre: "platformer" })?.id).toBe("platformer");
    expect(selectTemplate(brief("Pixel Jump", "A 2D side-scrolling pixel platformer"), { genre: "platformer" })).toBeNull();
    expect(selectTemplate(brief("Tower Guard", "Defend the castle"), { genre: "tower-defense" })).toBeNull();
  });

  it("names the template of a workspace from its meta file", () => {
    const paths = ["TEMPLATE.md", "src/main.ts"];
    expect(workspaceTemplate(paths, JSON.stringify({ template: "kart", version: "x" }))?.id).toBe("kart");
    expect(workspaceTemplate(paths, JSON.stringify({ template: "platformer" }))?.id).toBe("platformer");
    expect(workspaceTemplate(paths, "not json")).toBeNull();
    expect(workspaceTemplate(["src/main.ts"], JSON.stringify({ template: "kart" }))).toBeNull();
  });

  it("copies the template into a workspace and adapts the plan", async () => {
    const written = new Map<string, string>();
    const sandbox = { writeFile: async (_g: string, path: string, bytes: Uint8Array) => void written.set(path, new TextDecoder().decode(bytes)) } as unknown as SandboxClient;
    const runner = getTemplate("runner")!;
    const files = await applyTemplate(sandbox, "game-1", runner);
    for (const path of ["src/main.ts", "src/game/theme.ts", "src/game/config.ts", "vite.config.ts", "TEMPLATE.md"]) expect(files).toContain(path);
    expect(written.get("vite.config.ts")).toContain("gamesmith-assets");
    expect(workspaceTemplate(written.keys(), written.get("src/game/.template.json") ?? null)?.id).toBe("runner");
    expect(workspaceTemplate(["src/main.ts"])).toBeNull();

    const plan = planForTemplate(
      planFromBrief({ title: "Rail Rush", pitch: "Endless runner", loop: "endless-runner", goal: "", challenge: "", controls: [], world: "", style: "", feel: "" }),
      runner,
    );
    expect(plan.files.map((f) => f.path)).toContain("src/game/theme.ts");
    expect(templateInstructions(runner, true)).toMatch(/Do NOT rewrite it/);
  });
});
