import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it } from "vitest";

import { getTemplate, listTemplates } from "@/lib/server/agent/templates";
import { compileThemeSpec, mergeSpec, setDressing, themeFileFor } from "@/lib/server/agent/theme/compile";
import { detectEnvironment, detectHero, fallbackSpec } from "@/lib/server/agent/theme/fallback";
import { KITS, kitModelIds } from "@/lib/server/agent/theme/kits";
import { buildTheme, effectiveTime, renderThemeSource, resolveLook, runnerHeroModel, serialize } from "@/lib/server/agent/theme/render";
import { ENVIRONMENTS, themeSpecSchema, type ThemeSpec } from "@/lib/server/agent/theme/spec";
import type { GameBrief } from "@/lib/workspace/types";

import full from "@/lib/server/agent/assets-manifest.json";

import { usage } from "./support/agent";

const assets = (full as { assets: { id: string; animations: string[] }[] }).assets;
const ids = new Set(assets.map((a) => a.id));

function brief(title: string, pitch: string, world = "", style = ""): GameBrief {
  return { title, pitch, loop: "", goal: "", challenge: "", controls: [], world, style, feel: "" };
}

const PROMPTS: [string, GameBrief, Partial<ThemeSpec>][] = [
  ["runner", brief("Frostfall Dash", "A fox runs through a snowy pine forest at dusk, dodging logs"), { environment: "snow", time: "dusk", weather: "snow", hero: "fox" }],
  ["kart", brief("Lava Circuit", "Kart racing around a volcano island with lava pools"), { environment: "lava", weather: "embers" }],
  ["platformer", brief("Coral Quest", "An underwater platformer across coral reefs"), { environment: "underwater", weather: "bubbles" }],
  ["kart", brief("Neon Drift", "Neon city kart racing at night under synthwave skies"), { environment: "neon", time: "night" }],
  ["runner", brief("Dune Dash", "A cowboy runner through desert canyons"), { environment: "desert", hero: "cowboy" }],
  ["platformer", brief("Vine Leap", "A jungle platformer with temple ruins"), { environment: "jungle" }],
  ["runner", brief("Star Sprint", "A space runner: an astronaut dashes across a moon base"), { environment: "space", hero: "astronaut" }],
  ["kart", brief("Maple Cup", "An autumn kart race through falling leaves"), { environment: "autumn", weather: "leaves" }],
];

describe("theme fallback mapping", () => {
  it.each(PROMPTS)("maps a %s brief to the right environment, time, weather and hero", (template, b, want) => {
    const spec = fallbackSpec(b, template);
    expect(themeSpecSchema.parse(spec)).toEqual(spec);
    for (const [key, value] of Object.entries(want)) expect(spec[key as keyof ThemeSpec], key).toEqual(value);
    expect(spec.title).toBe(b.title);
  });

  it("does not mistake controls or common words for a world", () => {
    expect(detectEnvironment("press space to jump over the gaps", "meadow")).toBe("meadow");
    expect(detectEnvironment("unlock skins and master your skills", "city")).toBe("city");
    expect(detectEnvironment("a neon city at night", "meadow")).toBe("neon");
    expect(detectHero("a robot cat dashes across rooftops")).toBe("robot");
    expect(detectHero("play as a polar bear")).toBe("polar bear");
    expect(detectHero("no character here")).toBeUndefined();
  });

  it("falls back to the template's own world when nothing matches", () => {
    expect(fallbackSpec(brief("Untitled", "Dodge things"), "runner").environment).toBe("city");
    expect(fallbackSpec(brief("Untitled", "Race things"), "kart").environment).toBe("meadow");
  });
});

describe("theme spec from the model", () => {
  const base = fallbackSpec(brief("Frostfall Dash", "A fox in the snow"), "runner");

  it("keeps valid fields and replaces invalid ones with the fallback", () => {
    const merged = mergeSpec(
      {
        environment: "LAVA",
        time: "noon",
        weather: "embers",
        weatherDensity: "0.9",
        title: "  Ember   Run  ",
        palette: { primary: "#123456", accent: "red" },
        hero: "dragon",
        words: { coin: "Embers", chaser: "x".repeat(80) },
        props: ["obsidian spikes", "lava pools"],
        music: "metal",
        hud: "neon",
        hook: "The floor cracks into lava behind you",
      },
      base,
    );
    expect(merged.environment).toBe("lava");
    expect(merged.time).toBe(base.time);
    expect(merged.weather).toBe("embers");
    expect(merged.weatherDensity).toBe(0.9);
    expect(merged.title).toBe("Ember Run");
    expect(merged.palette).toEqual({ primary: "#123456", accent: base.palette.accent });
    expect(merged.words.coin).toBe("Embers");
    expect(merged.words.chaser!.length).toBeLessThanOrEqual(24);
    expect(merged.music).toBe(base.music);
    expect(merged.hud).toBe("neon");
    expect(themeSpecSchema.safeParse(merged).success).toBe(true);
  });

  it("uses the model's structured answer and records usage", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: async () => ({
        content: [{ type: "text", text: JSON.stringify({ environment: "snow", time: "dusk", weather: "snow", weatherDensity: 0.7, title: "Frostfall Dash", tagline: "Outrun the blizzard.", palette: { primary: "#4a6fa5", accent: "#ff9a3d" }, hero: "fox", rival: "the yeti", music: "dreamy", hud: "glass", hook: "Aurora lights that speed you up" }) }],
        finishReason: { unified: "stop", raw: undefined },
        usage: usage(300, 120),
        warnings: [],
      }),
    });
    const result = await compileThemeSpec({ brief: brief("Frostfall Dash", "fox runner"), templateId: "runner", model });
    expect(result.source).toBe("model");
    expect(result.spec).toMatchObject({ environment: "snow", time: "dusk", weather: "snow", hero: "fox", hook: "Aurora lights that speed you up" });
    expect(result.usage?.inputTokens).toBe(300);
  });

  it("parses a JSON reply from a model without structured output, and falls back on garbage", async () => {
    const reply = (text: string) =>
      new MockLanguageModelV4({
        doGenerate: async () => ({ content: [{ type: "text", text }], finishReason: { unified: "stop", raw: undefined }, usage: usage(10, 10), warnings: [] }),
      });
    const ok = await compileThemeSpec({ brief: brief("Lava Circuit", "volcano kart"), templateId: "kart", model: reply('Sure! ```json\n{"environment":"lava","time":"night","weather":"ash","weatherDensity":0.5,"words":{"boost":"Magma Boost","bad":3},"props":["rocks",4]}\n```'), structured: false });
    expect(ok.source).toBe("model");
    expect(ok.spec).toMatchObject({ environment: "lava", time: "night", weather: "ash", words: { boost: "Magma Boost" }, props: ["rocks"] });
    const bad = await compileThemeSpec({ brief: brief("Lava Circuit", "volcano kart"), templateId: "kart", model: reply("no idea"), structured: false });
    expect(bad.source).toBe("fallback");
    expect(bad.spec.environment).toBe("lava");
    const thrown = await compileThemeSpec({
      brief: brief("Lava Circuit", "volcano kart"),
      templateId: "kart",
      model: new MockLanguageModelV4({
        doGenerate: async () => {
          throw new Error("provider down");
        },
      }),
    });
    expect(thrown.source).toBe("fallback");
    expect(thrown.error).toContain("provider down");
  });
});

describe("environment kits", () => {
  it.each(ENVIRONMENTS)("every model the %s kit names is in the asset library", (env) => {
    for (const id of kitModelIds(KITS[env])) expect(ids.has(id), `${env}: ${id}`).toBe(true);
  });

  it("platformer enemies and runner chasers have the clips the templates play", () => {
    for (const env of ENVIRONMENTS) {
      const enemy = KITS[env].platformer.enemy;
      const entry = assets.find((a) => a.id === enemy.model)!;
      expect(entry.animations, env).toEqual(expect.arrayContaining([enemy.walk, enemy.die]));
      const chaser = assets.find((a) => a.id === KITS[env].runner.chaser)!;
      expect(chaser.animations.some((c) => /run|sprint|walk|flying/i.test(c)), `${env} chaser`).toBe(true);
    }
  });

  it("night, neon, space and lava worlds use a gradient sky with stars or glow; daylight uses the physical sky", () => {
    expect(resolveLook({ environment: "meadow", time: "day", palette: { primary: "#000000", accent: "#ffffff" } }).sky.physical).toBe(true);
    const night = resolveLook({ environment: "snow", time: "night", palette: { primary: "#000000", accent: "#ffffff" } });
    expect(night.sky.physical).toBe(false);
    expect(night.sky.stars).toBeGreaterThan(0.5);
    expect(resolveLook({ environment: "space", time: "day", palette: { primary: "#000000", accent: "#ffffff" } }).sky.stars).toBe(1);
    expect(effectiveTime("neon", "day")).toBe("night");
    expect(effectiveTime("lava", "day")).toBe("dusk");
    expect(KITS.lava.look.alt.pattern).toBe("lava");
    expect(KITS.lava.look.ground.glowIntensity).toBeGreaterThan(1);
  });
});

describe("theme rendering", () => {
  it("picks the brief's hero for the runner, and validates a model-picked id", () => {
    expect(runnerHeroModel({ hero: "a fox", environment: "snow" })).toBe("kenney-cube-pets/animal-fox");
    expect(runnerHeroModel({ hero: "brave knights", environment: "city" })).toBe("quaternius-characters/knight-male");
    expect(runnerHeroModel({ hero: "zorblax", environment: "space" })).toBe(KITS.space.runner.skins[0]);
    expect(runnerHeroModel({ hero: "x", heroModel: "kenney-cube-pets/animal-panda", environment: "city" }, ids)).toBe("kenney-cube-pets/animal-panda");
    expect(runnerHeroModel({ hero: "x", heroModel: "kenney-food/apple", environment: "city" }, ids)).toBe(KITS.city.runner.skins[0]);
  });

  it("adds set dressing the spec names, picked from the asset library by tag", () => {
    const picks = setDressing(["pumpkins", "hay bales", "zzz", "barrels", "crates"]);
    expect(picks).toEqual(expect.arrayContaining(["kenney-graveyard/hay-bale"]));
    expect(picks.length).toBeLessThanOrEqual(3);
    for (const id of picks) expect(ids.has(id)).toBe(true);
    const t = getTemplate("kart")!;
    const spec = { ...fallbackSpec(brief("Maple Cup", "autumn kart"), "kart"), props: ["hay bales"] };
    const file = themeFileFor("kart", spec, t.themeDefaults!, t.files.find((f) => f.path === "src/game/theme.ts")!.content);
    expect(file.extras).toEqual(["kenney-graveyard/hay-bale"]);
    expect(file.content).toContain('"kenney-graveyard/hay-bale"');
  });

  it("serializes plain data as a readable TS literal", () => {
    expect(serialize({ a: 1.23456, "b-c": ["x", 'say "hi"'], d: { e: true } })).toBe(`{ a: 1.2346, "b-c": ["x", 'say "hi"'], d: { e: true } }`);
    expect(serialize({ track: { style: "road" }, sky: { mode: "gradient" } })).toBe(`{ track: { style: "road" as "rails" | "road" }, sky: { mode: "gradient" as "physical" | "gradient" } }`);
    expect(serialize({ weather: { kind: "snow" } })).toContain('kind: "snow" as "none" | "snow" | "rain"');
  });

  it.each(PROMPTS)("writes a %s theme.ts that carries the spec through", (template, b) => {
    const t = getTemplate(template)!;
    const spec = fallbackSpec(b, template);
    const file = themeFileFor(template, spec, t.themeDefaults!, t.files.find((f) => f.path === "src/game/theme.ts")!.content);
    expect(file.path).toBe("src/game/theme.ts");
    expect(file.content).toMatch(/^import type \{ Theme \} from "\.\/theme-types";/);
    expect(file.content).toContain(`title: ${JSON.stringify(spec.title)}`);
    expect(file.content).toContain(`kind: "${spec.weather}"`);
    expect(file.content).not.toMatch(/^\s*\/\/|\/\*/m);
    for (const m of file.content.matchAll(/"((?:kenney|quaternius)-[a-z-]+\/[a-z0-9-]+)"/g)) expect(ids.has(m[1]!), m[1]).toBe(true);
    const theme = buildTheme(template, spec, t.themeDefaults!) as Record<string, unknown>;
    for (const key of Object.keys(t.themeDefaults!)) expect(theme, key).toHaveProperty(key);
  });

  it("turns on the underwater and lava biome packs in every template, and leaves other worlds bare", () => {
    for (const template of ["runner", "kart", "platformer"]) {
      const t = getTemplate(template)!;
      const water = fallbackSpec(brief("Coral Quest", `an underwater ${template} across coral reefs`), template);
      const lava = fallbackSpec(brief("Lava Run", `a ${template} on a volcano with lava rivers`), template);
      const city = fallbackSpec(brief("Rail Rush", `a subway city ${template}`), template);
      const biome = (spec: ThemeSpec) => (buildTheme(template, spec, t.themeDefaults!) as { biome: { kind: string; density: number; colors: Record<string, unknown> } }).biome;
      expect(water.environment).toBe("underwater");
      expect(biome(water).kind, template).toBe("underwater");
      expect(biome(water).colors.coral as string[]).toHaveLength(5);
      expect(biome(water).colors.bubbles).toMatch(/^#[0-9a-f]{6}$/);
      expect(biome(lava).kind, template).toBe("lava");
      expect(biome(lava).colors.magma).toMatch(/^#[0-9a-f]{6}$/);
      expect(biome(city).kind, template).toBe("none");
      const source = themeFileFor(template, water, t.themeDefaults!, t.files.find((f) => f.path === "src/game/theme.ts")!.content).content;
      expect(source).toContain('kind: "underwater" as "none" | "underwater" | "lava"');
    }
  });

  it("platformer skins share one clip family the models really have", () => {
    for (const hero of ["fox", "robot", "ghost", "hero", "girl"]) {
      const t = getTemplate("platformer")!;
      const theme = buildTheme("platformer", { ...fallbackSpec(brief("x", "a platformer"), "platformer"), hero }, t.themeDefaults!) as { player: { clips: Record<string, string> }; skins: { model: string }[] };
      for (const skin of theme.skins) {
        const entry = assets.find((a) => a.id === skin.model)!;
        for (const clip of new Set(Object.values(theme.player.clips))) expect(entry.animations, `${hero}: ${skin.model} ${clip}`).toContain(clip);
      }
    }
  });

  it(
    "every environment kit compiles into a theme.ts that type-checks in all three templates",
    () => {
      const filesDir = join(process.cwd(), "sandbox/template/files");
      for (const template of listTemplates()) {
        const dir = mkdtempSync(join(tmpdir(), `gs-theme-${template.id}-`));
        try {
          cpSync(join(filesDir, "templates", template.id, "src"), join(dir, "src"), { recursive: true });
          cpSync(join(filesDir, "src/kit"), join(dir, "src/kit"), { recursive: true });
          writeFileSync(join(dir, "tsconfig.json"), readFileSync(join(filesDir, "tsconfig.json")));
          symlinkSync(join(filesDir, "node_modules"), join(dir, "node_modules"));
          const source = template.files.find((f) => f.path === "src/game/theme.ts")!.content;
          for (const env of ENVIRONMENTS) {
            for (const time of ["day", "night"] as const) {
              const spec = { ...fallbackSpec(brief(`${env} ${template.id}`, `a ${env} game`), template.id), time };
              writeFileSync(join(dir, `src/game/theme-${env}-${time}.ts`), renderThemeSource(template.id, spec, template.themeDefaults!, source));
            }
          }
          execFileSync(process.execPath, [join(filesDir, "node_modules/typescript/bin/tsc"), "--noEmit", "-p", dir], { stdio: "pipe", timeout: 120_000 });
        } catch (error) {
          throw new Error(`${template.id}: ${String((error as { stdout?: Buffer }).stdout ?? error).slice(0, 2000)}`);
        } finally {
          rmSync(dir, { recursive: true, force: true });
        }
      }
    },
    300_000,
  );
});
