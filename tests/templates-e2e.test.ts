import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.PLATFORM_ANTHROPIC_API_KEY = "sk-platform-test";
});

vi.mock("@clerk/nextjs/server", () => ({
  auth: async () => ({ userId: null, orgId: null, redirectToSignIn: () => {} }),
  currentUser: async () => null,
}));

import { MemoryBus } from "@/lib/server/agent/bus";
import { setAgentRuntimeForTests } from "@/lib/server/agent/queue";
import { executeRun } from "@/lib/server/agent/runner";
import { createRun } from "@/lib/server/agent/service";
import { db } from "@/lib/db";
import { gameVersions, messages, runUsage } from "@/lib/db/schema";
import { SandboxClient } from "@/lib/server/sandbox/client";
import { setSandboxClientForTests } from "@/lib/server/sandbox/service";
import { getWallet } from "@/lib/server/billing/wallet";

import { call, fakeSandbox, finish, scriptedModel, text } from "./support/agent";
import { createGame, createUser } from "./support/factories";

const brief = {
  title: "Neon Rooftop Run",
  pitch: "A neon cyberpunk rooftop runner: a robot cat dashes across glowing rooftops dodging maglev trains.",
  loop: "endless-runner: switch lanes, jump and roll past maglevs and barriers, grab data chips, outrun the security drone.",
  goal: "Run as far as you can",
  challenge: "Faster every minute",
  controls: [
    { keys: ["Left", "Right"], action: "Change lane" },
    { keys: ["Up"], action: "Jump" },
    { keys: ["Down"], action: "Roll" },
  ],
  world: "Rain-slick rooftops at night under a magenta sky",
  style: "neon-night: magenta and cyan glow",
  feel: "Fast and slick",
};

const edits = [
  { find: 'id: "rail-rush",', replace: 'id: "neon-rooftop-run",' },
  { find: 'title: "Rail Rush",', replace: 'title: "Neon Rooftop Run",' },
  { find: 'tagline: "Dodge the trains. Grab the coins. Don\'t get caught.",', replace: 'tagline: "Dash the rooftops. Grab data chips. Outrun the drone.",' },
  { find: 'words: { coin: "Coins", chaser: "the Guard", board: "Hoverboard", run: "Run", score: "Score" },', replace: 'words: { coin: "Chips", chaser: "the Drone Cop", board: "Hoverboard", run: "Run", score: "Score" },' },
  { find: 'accent: "#ffcf33",', replace: 'accent: "#00f0ff",' },
  { find: 'panel: "rgba(18, 34, 64, 0.82)",', replace: 'panel: "rgba(30, 8, 52, 0.84)",' },
  { find: 'logo: ["#fff6c9", "#ffcf33", "#ff8a1f"]', replace: 'logo: ["#e9fbff", "#00f0ff", "#ff2bd6"]' },
  { find: 'logoStroke: "#3a1d00",', replace: 'logoStroke: "#1a0030",' },
  { find: 'top: "#3f8ee8",', replace: 'top: "#0b0222",' },
  { find: 'horizon: "#bfe3ff",', replace: 'horizon: "#ff2bd6",' },
  { find: 'bottom: "#e9d6b8",', replace: 'bottom: "#1a0634",' },
  { find: 'sun: "#fff1c4",', replace: 'sun: "#ffd0f5",' },
  { find: "clouds: 0.55,", replace: "clouds: 0.25," },
  { find: 'fog: { color: "#c9e4f7", near: 45, far: 165 },', replace: 'fog: { color: "#5a136e", near: 30, far: 150 },' },
  { find: 'hemiSky: "#dff1ff",', replace: 'hemiSky: "#9a7bff",' },
  { find: 'hemiGround: "#8a7a63",', replace: 'hemiGround: "#2a0d3a",' },
  { find: 'sun: "#fff0d6",', replace: 'sun: "#ff8be8",' },
  { find: "bloom: { strength: 0.35, radius: 0.5, threshold: 0.82, onPhones: false },", replace: "bloom: { strength: 0.9, radius: 0.55, threshold: 0.55, onPhones: true }," },
  { find: 'style: "rails" as "rails" | "road",', replace: 'style: "road" as "rails" | "road",' },
  { find: 'ground: "#8f8271",', replace: 'ground: "#1c1430",' },
  { find: 'groundDetail: "#6f6353",', replace: 'groundDetail: "#3a2a5c",' },
  { find: 'side: "#b9b2a6",', replace: 'side: "#2b2140",' },
  { find: 'sideEdge: "#e8e1d4",', replace: 'sideEdge: "#00f0ff",' },
  { find: 'stripeA: "#ffd23f",', replace: 'stripeA: "#ff2bd6",' },
  { find: 'model: "quaternius-characters/casual-female",\n    height: 1.75,', replace: 'model: "kenney-cube-pets/animal-cat",\n    height: 1.3,' },
  { find: '{ id: "jade", name: "Jade", model: "quaternius-characters/casual-female", price: 0 },', replace: '{ id: "byte", name: "Byte the Cat", model: "kenney-cube-pets/animal-cat", price: 0, tint: "#b9c6ff" },' },
  { find: 'model: "quaternius-characters/worker-male",\n    height: 1.9,\n    tint: "#ffffff",', replace: 'model: "quaternius-robot/robot",\n    height: 2,\n    tint: "#ff9af0",' },
  { find: 'trainFront: "kenney-train/train-electric-subway-a",', replace: 'trainFront: "kenney-train/train-electric-bullet-a",' },
  { find: 'movingFront: "kenney-train/train-electric-subway-a",', replace: 'movingFront: "kenney-train/train-electric-bullet-b",' },
  { find: 'model: "kenney-platformer/coin-gold",', replace: 'model: "kenney-platformer/jewel",' },
  { find: "bpm: 128,", replace: "bpm: 140," },
];

let bus: MemoryBus;
let sandbox: ReturnType<typeof fakeSandbox>;
let running: Promise<unknown>[];

function useModel(model: ReturnType<typeof scriptedModel>["model"], client?: SandboxClient) {
  setAgentRuntimeForTests({
    bus,
    inline: (runId) => {
      const p = executeRun(runId, { bus, modelFor: () => model, sandbox: () => client ?? sandbox.client, heartbeatMs: 50, playtest: null, templateRetryMs: 5 });
      running.push(p);
      return p;
    },
  });
}

beforeEach(() => {
  bus = new MemoryBus();
  sandbox = fakeSandbox({ "package.json": "{}", "src/main.ts": "start()", "vite.config.ts": "old" });
  running = [];
  setSandboxClientForTests(sandbox.client);
});

afterEach(() => {
  setAgentRuntimeForTests(null);
  setSandboxClientForTests(null);
});

describe("runner template end to end (scripted model)", () => {
  it("starts a runner idea from the template and re-themes it", async () => {
    await createUser("user_a");
    const game = await createGame("user_a");
    await getWallet("user_a");

    const first = scriptedModel([[call("b1", "propose_brief", { brief }), finish("tool-calls")]]);
    useModel(first.model);
    await createRun("user_a", game.id, { kind: "prompt", text: "neon cyberpunk rooftop runner with a robot cat" });
    await Promise.all(running);
    running = [];

    const second = scriptedModel([
      [call("s1", "search_assets", { query: "cat", animated: true }), finish("tool-calls")],
      [...text("t1", "Re-theming the runner for neon rooftops."), call("e1", "edit_file", { path: "src/game/theme.ts", edits: edits.slice(0, 16) }), finish("tool-calls")],
      [call("e2", "edit_file", { path: "src/game/theme.ts", edits: edits.slice(16) }), finish("tool-calls")],
      [call("k1", "checkpoint", { label: "Neon rooftops" }), finish("tool-calls")],
      [...text("t2", "Byte the robot cat now dashes across neon rooftops. Try rolling under the pink barriers."), finish("stop")],
    ]);
    useModel(second.model);
    await createRun("user_a", game.id, { kind: "approve" });
    await Promise.all(running);

    const files = sandbox.files;
    expect(files.get("TEMPLATE.md")).toMatch(/Runner template/);
    expect(files.get("vite.config.ts")).toContain("gamesmith-assets");
    expect(files.get("src/game/obstacles.ts")).toBeTruthy();
    const theme = files.get("src/game/theme.ts")!;
    expect(theme).toContain('title: "Neon Rooftop Run"');
    expect(theme).toContain('"kenney-cube-pets/animal-cat"');
    expect(sandbox.snapshots).toEqual(["v1", "v2"]);
    const versions = await db().select().from(gameVersions).where(eq(gameVersions.gameId, game.id));
    expect(versions.find((v) => v.number === 1)!.filesChanged).toBeGreaterThan(10);
    const shown = (await db().select().from(messages).where(eq(messages.gameId, game.id))).flatMap((m) => m.parts).find((p) => p.type === "plan");
    expect(shown?.type === "plan" && shown.plan.files.map((f) => f.path)).toEqual(expect.arrayContaining(["src/game/theme.ts", "src/game/obstacles.ts"]));
    const afterFirstEdit = JSON.stringify(second.model.doStreamCalls[2]!.prompt);
    expect(afterFirstEdit).toContain("saved v1 automatically");
    expect(afterFirstEdit).toMatch(/Tasks 2\/3/);

    const prompt = JSON.stringify(second.model.doStreamCalls[0]!.prompt);
    expect(prompt).toContain("Runner template: how to make it THIS game");
    expect(prompt).toContain("Do NOT rewrite it");
    expect(prompt).toContain("### src/game/theme.ts (current");
    expect(prompt).toContain("src/game/player.ts");
    expect(prompt).toContain("jump(): boolean");
    expect(prompt).toContain("search_assets");
    const afterSearch = JSON.stringify(second.model.doStreamCalls[1]!.prompt);
    expect(afterSearch).toContain("kenney-cube-pets/animal-cat");

    if (process.env.DUMP_WORKSPACE) {
      for (const [path, content] of files) {
        const out = join(process.env.DUMP_WORKSPACE, path);
        mkdirSync(dirname(out), { recursive: true });
        writeFileSync(out, content);
      }
    }
  });

  it("records a template build that saved a version as a template run, even when the model wrote nothing", async () => {
    await createUser("user_a");
    const game = await createGame("user_a");
    await getWallet("user_a");
    useModel(scriptedModel([[call("b1", "propose_brief", { brief }), finish("tool-calls")]]).model);
    const briefRun = await createRun("user_a", game.id, { kind: "prompt", text: "neon cyberpunk rooftop runner with a robot cat" });
    await Promise.all(running);
    running = [];
    useModel(
      scriptedModel([
        [call("k1", "checkpoint", { label: "Runner as is" }), finish("tool-calls")],
        [...text("t1", "Saved the runner."), finish("stop")],
      ]).model,
    );
    const build = await createRun("user_a", game.id, { kind: "approve" });
    await Promise.all(running);
    expect(sandbox.snapshots).toEqual(["v1"]);
    const rows = await db().select().from(runUsage).where(eq(runUsage.gameId, game.id));
    expect(rows.find((r) => r.runId === build.runId)?.runMode).toBe("template");
    expect(rows.find((r) => r.runId === briefRun.runId)?.runMode ?? null).toBeNull();
  });

  it("retries a failed template copy once, then stops with a clear message and a keep going button", async () => {
    await createUser("user_a");
    const game = await createGame("user_a");
    await getWallet("user_a");
    useModel(scriptedModel([[call("b1", "propose_brief", { brief }), finish("tool-calls")]]).model);
    await createRun("user_a", game.id, { kind: "prompt", text: "neon cyberpunk rooftop runner with a robot cat" });
    await Promise.all(running);
    running = [];
    let themeWrites = 0;
    const flaky = new SandboxClient("http://manager:4100", "token", async (input, init) => {
      if ((init?.method ?? "GET") === "PUT" && String(input).includes("src/game/theme.ts")) {
        themeWrites++;
        return Response.json({ error: "Internal error" }, { status: 500 });
      }
      return sandbox.fetchImpl(input, init);
    });
    const build = scriptedModel([[...text("t", "never"), finish("stop")]]);
    useModel(build.model, flaky);
    await createRun("user_a", game.id, { kind: "approve" });
    await Promise.all(running);
    expect(themeWrites).toBe(2);
    expect(build.calls()).toBe(0);
    const parts = (await db().select().from(messages).where(eq(messages.gameId, game.id))).flatMap((m) => m.parts);
    expect(parts).toContainEqual({ type: "error", message: "Smith couldn't copy the starter template into your game. Your files are safe. Try again.", retry: "Keep going" });
  });
});
