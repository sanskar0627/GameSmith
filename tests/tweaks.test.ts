import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { toModelMessages } from "@/lib/server/agent/history";
import { planFromBrief, withTunablesFile } from "@/lib/server/agent/planner";
import { mergeOverrides, parseOverrides, tweakLabel } from "@/lib/server/tweaks/service";
import { applyTunableEdits, inferRange, locateName, parseTunables, TunableError } from "@/lib/server/tweaks/tunables";
import { describeSelection, objectEditsSaveable, snapToStep, MAX_BRIDGE_MESSAGE_CHARS, readBridgeMessage } from "@/lib/tweaks/bridge";
import type { SelectedObject } from "@/lib/tweaks/types";

const runner = (file: string) => readFileSync(`sandbox/template/files/templates/runner/src/game/${file}`, "utf8");
const fixture = (game: string) => readFileSync(`tests/fixtures/games/${game}/src/game/tunables.ts`, "utf8");

const DEFINED = `import { defineTunables } from "../kit";

export const T = defineTunables({
  player: {
    speed: { value: 9, min: 2, max: 20, step: 0.5 },
    jump: 12,
    lives: 3,
  },
  world: {
    sky: '#7fc8ff',
    fog: true,
    mode: { value: "day", options: ["day", "night", "dusk"] },
    tint: { value: 0xff8800, label: "Glow tint" },
  },
  palette: ["#ff6f91", "#ffd27a", "#6ad16a"],
  title: "Moon Hop",
});

export const NOT_TUNABLE = { speed: 4 };
`;

describe("tunables parsing", () => {
  it("infers controls from a defineTunables file", () => {
    const tunables = parseTunables("src/game/tunables.ts", DEFINED);
    const by = (id: string) => tunables.find((t) => t.path.join(".") === id);
    expect(by("T.player.speed.value")).toMatchObject({ kind: "number", value: 9, min: 2, max: 20, step: 0.5, livePath: ["T", "player", "speed"], group: "Player" });
    expect(by("T.player.jump")).toMatchObject({ kind: "number", value: 12, min: 0, step: 1 });
    expect(by("T.player.lives")).toMatchObject({ kind: "number", step: 1 });
    expect(by("T.world.sky")).toMatchObject({ kind: "color", value: "#7fc8ff", colorFormat: "hex-string" });
    expect(by("T.world.fog")).toMatchObject({ kind: "boolean", value: true });
    expect(by("T.world.mode.value")).toMatchObject({ kind: "enum", value: "day", options: ["day", "night", "dusk"], livePath: ["T", "world", "mode"] });
    expect(by("T.world.tint.value")).toMatchObject({ kind: "color", value: "#ff8800", colorFormat: "hex-number", label: "Glow tint" });
    expect(by("T.palette")).toMatchObject({ kind: "palette", value: ["#ff6f91", "#ffd27a", "#6ad16a"] });
    expect(by("T.title")).toMatchObject({ kind: "text", value: "Moon Hop" });
    expect(tunables.some((t) => t.path[0] === "NOT_TUNABLE")).toBe(false);
    expect(new Set(tunables.map((t) => t.id)).size).toBe(tunables.length);
  });

  it("reads the runner template's config and theme", () => {
    const config = parseTunables("src/game/config.ts", runner("config.ts"));
    const theme = parseTunables("src/game/theme.ts", runner("theme.ts"));
    expect(config.length).toBeGreaterThan(40);
    expect(config.find((t) => t.path.join(".") === "CONFIG.speed.max")).toMatchObject({ kind: "number", value: 27, group: "Speed" });
    expect(config.find((t) => t.path.join(".") === "CONFIG.spawn.trainChance")).toMatchObject({ min: 0, max: 1, step: 0.01 });
    expect(config.find((t) => t.path.join(".") === "CONFIG.camera.fov")).toMatchObject({ min: 20, max: 120 });
    expect(config.find((t) => t.path.join(".") === "CONFIG.camera.offset.y")?.label).toBe("Offset y");
    expect(theme.find((t) => t.path.join(".") === "THEME.track.style")).toMatchObject({ kind: "enum", options: ["rails", "road"] });
    expect(theme.find((t) => t.path.join(".") === "THEME.ui.logo")).toMatchObject({ kind: "palette" });
    expect(theme.find((t) => t.path.join(".") === "THEME.fog.color")).toMatchObject({ kind: "color", value: "#c9e4f7" });
    expect(theme.find((t) => t.path.join(".") === "THEME.grade.bloom.onPhones")).toMatchObject({ kind: "boolean", label: "Bloom on phones" });
    expect(theme.find((t) => t.path.join(".") === "THEME.ui.font")).toBeUndefined();
    expect(theme.some((t) => typeof t.value === "string" && /^[a-z0-9-]+\/[a-z0-9-]+$/.test(t.value))).toBe(false);
    expect(theme.find((t) => t.path.join(".") === "THEME.ui.text")?.group).toBe("UI");
  });

  it("finds tunables in all four reference games", () => {
    for (const game of ["platformer", "puzzle", "racer", "shooter"]) {
      const tunables = parseTunables("src/game/tunables.ts", fixture(game));
      expect(tunables.length, game).toBeGreaterThanOrEqual(8);
      expect(tunables.some((t) => t.kind === "color"), game).toBe(true);
      expect(tunables.every((t) => t.kind !== "number" || (t.min! <= (t.value as number) && (t.value as number) <= t.max!)), game).toBe(true);
    }
  });

  it("ignores other files unless they call defineTunables", () => {
    expect(parseTunables("src/game/player.ts", "export const SPEED = { run: 5 };")).toEqual([]);
    expect(parseTunables("src/game/config.ts", "export const SPEED = 5;")).toEqual([]);
  });

  it("picks sensible slider ranges", () => {
    expect(inferRange("speed", 12)).toEqual({ min: 0, max: 50, step: 1 });
    expect(inferRange("chance", 0.3)).toEqual({ min: 0, max: 1, step: 0.01 });
    expect(inferRange("gravity", -26)).toMatchObject({ min: -100, max: 0 });
    expect(inferRange("size", 0.035).max).toBeGreaterThan(0.035);
    expect(inferRange("fov", 64)).toEqual({ min: 20, max: 120, step: 1 });
  });
});

describe("AST write-back", () => {
  it("rewrites only the literals that changed and keeps formatting", () => {
    const next = applyTunableEdits("src/game/tunables.ts", DEFINED, [
      { path: ["T", "player", "speed", "value"], value: 11.5 },
      { path: ["T", "player", "jump"], value: 14 },
      { path: ["T", "world", "sky"], value: "#112233" },
      { path: ["T", "world", "fog"], value: false },
      { path: ["T", "world", "mode", "value"], value: "night" },
      { path: ["T", "world", "tint", "value"], value: "#00ff00" },
      { path: ["T", "palette"], value: ["#000000", "#ffffff"] },
      { path: ["T", "title"], value: 'Moon "Hop" 2' },
    ]);
    expect(next).toContain("speed: { value: 11.5, min: 2, max: 20, step: 0.5 },");
    expect(next).toContain("jump: 14,");
    expect(next).toContain("sky: '#112233',");
    expect(next).toContain("fog: false,");
    expect(next).toContain('mode: { value: "night", options: ["day", "night", "dusk"] },');
    expect(next).toContain('tint: { value: 0x00ff00, label: "Glow tint" },');
    expect(next).toContain('palette: ["#000000", "#ffffff"],');
    expect(next).toContain('title: "Moon \\"Hop\\" 2",');
    expect(next).toContain("export const NOT_TUNABLE = { speed: 4 };");
    expect(next.split("\n").length).toBe(DEFINED.split("\n").length);
    const reparsed = parseTunables("src/game/tunables.ts", next);
    expect(reparsed.find((t) => t.path.join(".") === "T.world.mode.value")?.value).toBe("night");
  });

  it("edits nested template config, negatives and `as` casts", () => {
    const config = runner("config.ts");
    const next = applyTunableEdits("src/game/config.ts", config, [
      { path: ["CONFIG", "player", "slamVelocity"], value: -30 },
      { path: ["CONFIG", "spawn", "cars", "1"], value: 5 },
      { path: ["CONFIG", "speed", "max"], value: 0.1 + 0.2 },
    ]);
    expect(next).toContain("slamVelocity: -30,");
    expect(next).toContain("cars: [2, 5] as [number, number],");
    expect(next).toContain("max: 0.3,");
    expect(next.length - config.length).toBeLessThan(10);
    const theme = applyTunableEdits("src/game/theme.ts", runner("theme.ts"), [{ path: ["THEME", "track", "style"], value: "road" }]);
    expect(theme).toContain('style: "road" as "rails" | "road",');
  });

  it("refuses values that don't fit, unknown paths and code injection", () => {
    const edit = (path: string[], value: never) => () => applyTunableEdits("src/game/tunables.ts", DEFINED, [{ path, value }]);
    expect(edit(["T", "player", "jump"], "1); alert(1); (" as never)).toThrow(TunableError);
    expect(edit(["T", "player", "jump"], Number.NaN as never)).toThrow(TunableError);
    expect(edit(["T", "world", "fog"], 1 as never)).toThrow(TunableError);
    expect(edit(["T", "world", "sky"], "red" as never)).toThrow(TunableError);
    expect(edit(["T", "nope"], 1 as never)).toThrow(/Couldn't find/);
    expect(edit(["NOT_EXPORTED"], 1 as never)).toThrow(TunableError);
    const theme = runner("theme.ts");
    expect(() => applyTunableEdits("src/game/theme.ts", theme, [{ path: ["THEME", "track", "style"], value: "lava" }])).toThrow(TunableError);
    const injected = applyTunableEdits("src/game/tunables.ts", DEFINED, [{ path: ["T", "title"], value: '"; import("x"); "' }]);
    expect(parseTunables("src/game/tunables.ts", injected).find((t) => t.path.join(".") === "T.title")?.value).toBe('"; import("x"); "');
    expect(injected).not.toMatch(/^\s*import\("x"\)/m);
  });
});

describe("object overrides", () => {
  it("merges scale multiplicatively and keeps other fields", () => {
    const merged = mergeOverrides({ coin: { scale: 1.5, color: "#ffcc00" } }, { coin: { scale: 2 }, crate: { hidden: true, copies: [[1, 0, 2]] } });
    expect(merged).toEqual({ coin: { scale: 3, color: "#ffcc00" }, crate: { hidden: true, copies: [[1, 0, 2]] } });
    expect(mergeOverrides({ coin: { scale: 2 } }, { coin: { scale: 0.5 } })).toEqual({ coin: {} });
    expect(parseOverrides("not json")).toEqual({});
    expect(parseOverrides("[1]")).toEqual({});
  });

  it("keeps objects named like Object.prototype members as plain entries", () => {
    const changes = JSON.parse('{"__proto__": {"hidden": true}, "constructor": {"scale": 2}, "toString": {"color": "#ff0000"}}');
    const merged = mergeOverrides({}, changes);
    expect(JSON.parse(JSON.stringify(merged))).toEqual(changes);
    expect(Object.getPrototypeOf(merged)).toBe(Object.prototype);
    const again = mergeOverrides(parseOverrides(JSON.stringify(merged)), JSON.parse('{"constructor": {"scale": 2}}'));
    expect(JSON.parse(JSON.stringify(again)).constructor).toEqual({ scale: 4 });
  });

  it("labels versions plainly", () => {
    expect(tweakLabel({ edits: [{ file: "a", path: ["A", "b"], value: 1 }], objects: {} })).toBe("Tweaked 1 value");
    expect(tweakLabel({ edits: [], objects: { a: {}, b: {} } })).toBe("Tweaked 2 objects");
  });
});

describe("locating objects in source", () => {
  it("finds the line that names an object, preferring the hinted file", () => {
    const files = [
      { path: "src/game/a.ts", source: 'const x = 1;\nnamed(mesh, "crate");' },
      { path: "src/game/b.ts", source: '\n\nnamed(other, "crate");' },
      { path: "src/kit/objects.ts", source: '"crate"' },
    ];
    expect(locateName(files, "crate")).toEqual({ file: "src/game/a.ts", line: 2 });
    expect(locateName(files, "crate", "src/game/b.ts")).toEqual({ file: "src/game/b.ts", line: 3 });
    expect(locateName([{ path: "src/game/theme.ts", source: 'model: "kenney-train/train-a",' }], "kenney-train/train-a")).toEqual({ file: "src/game/theme.ts", line: 1 });
    expect(locateName(files, "missing")).toBeNull();
  });
});

describe("bridge message validation", () => {
  const frame = {} as Window;
  const object: SelectedObject = { id: 7, name: "coin", type: "Mesh", count: 12, position: [1, 2, 3], scale: [1, 1, 1], color: "#ffcc00" };
  const event = (data: unknown, source: unknown = frame, origin = "null") => ({ data, source: source as MessageEventSource, origin });

  it("accepts well-formed messages from the preview frame only", () => {
    expect(readBridgeMessage(event({ type: "gamesmith:select", object }), frame, "http://p.local/x")).toEqual({ type: "gamesmith:select", object });
    expect(readBridgeMessage(event({ type: "gamesmith:select", object }, {}), frame, "http://p.local/x")).toBeNull();
    expect(readBridgeMessage(event({ type: "gamesmith:select", object }), null, "http://p.local/x")).toBeNull();
  });

  it("checks the origin", () => {
    const data = { type: "gamesmith:bridge", inspect: true };
    expect(readBridgeMessage(event(data, frame, "http://p.local"), frame, "http://p.local/p/abc/")).not.toBeNull();
    expect(readBridgeMessage(event(data, frame, "https://evil.example"), frame, "http://p.local/p/abc/")).toBeNull();
  });

  it("rejects oversized, malformed and unknown messages", () => {
    expect(readBridgeMessage(event({ type: "gamesmith:select", object: { ...object, name: "x".repeat(MAX_BRIDGE_MESSAGE_CHARS) } }), frame, null)).toBeNull();
    expect(readBridgeMessage(event({ type: "gamesmith:select", object: { ...object, position: [1, 2] } }), frame, null)).toBeNull();
    expect(readBridgeMessage(event({ type: "gamesmith:select", object: { ...object, file: "../../etc/passwd" } }), frame, null)).toBeNull();
    expect(readBridgeMessage(event({ type: "gamesmith:eval", code: "alert(1)" }), frame, null)).toBeNull();
    expect(readBridgeMessage(event("gamesmith:bridge"), frame, null)).toBeNull();
    const cyclic: Record<string, unknown> = { type: "gamesmith:bridge", inspect: true };
    cyclic.self = cyclic;
    expect(readBridgeMessage(event(cyclic), frame, null)).toBeNull();
  });

  it("snaps typed numbers to the setting's step", () => {
    expect(snapToStep(5.5, 1)).toBe(6);
    expect(snapToStep(9.3, 1)).toBe(9);
    expect(snapToStep(0.123, 0.01)).toBe(0.12);
    expect(snapToStep(1.25, 0.5)).toBe(1.5);
    expect(snapToStep(7, undefined)).toBe(7);
  });

  it("only offers saveable edits on objects the code names", () => {
    expect(objectEditsSaveable(object)).toBe(true);
    expect(objectEditsSaveable({ ...object, name: "Mesh", type: "Mesh" })).toBe(false);
    expect(objectEditsSaveable({ ...object, named: false, name: "Group", type: "Group" })).toBe(false);
    expect(objectEditsSaveable({ ...object, named: true, name: "Mesh", type: "Mesh" })).toBe(true);
    expect(readBridgeMessage(event({ type: "gamesmith:select", object: { ...object, named: false } }), frame, null)).toMatchObject({ object: { named: false } });
  });

  it("describes a selection for Smith", () => {
    const text = describeSelection({ ...object, file: "src/game/coins.ts", line: 12 });
    expect(text).toContain('"coin" (Mesh, 12 in the scene)');
    expect(text).toContain("Source: src/game/coins.ts:12");
    expect(text).toContain("Material color: #ffcc00");
  });
});

describe("planner keeps a tunables file", () => {
  it("adds src/game/tunables.ts before main.ts", () => {
    const plan = withTunablesFile(
      planFromBrief({ title: "Moon Hop", pitch: "Hop across moons", loop: "platformer", goal: "", challenge: "", controls: [], world: "", style: "", feel: "" }),
    );
    const paths = plan.files.map((f) => f.path);
    expect(paths).toContain("src/game/tunables.ts");
    expect(paths.indexOf("src/game/tunables.ts")).toBeLessThan(paths.indexOf("src/main.ts"));
    expect(withTunablesFile(plan).files.length).toBe(plan.files.length);
  });
});

describe("Ask Smith with a selection", () => {
  it("gives the model the selection context with the player's words", () => {
    const object: SelectedObject = { id: 3, name: "crate", type: "Mesh", count: 4, file: "src/game/view.ts", line: 52, position: [1, 0.4, 2], scale: [1, 1, 1], color: "#ff4d4d" };
    const [message] = toModelMessages([
      {
        id: "u1",
        role: "user",
        createdAt: new Date(0).toISOString(),
        parts: [{ type: "text", text: "Make these wooden" }],
        attachments: [{ kind: "selection", object, message: describeSelection(object) }],
      },
    ]);
    expect(message?.role).toBe("user");
    const content = String(message?.content);
    expect(content.startsWith("Make these wooden")).toBe(true);
    expect(content).toContain('Selected object: "crate"');
    expect(content).toContain("Source: src/game/view.ts:52");
  });
});
