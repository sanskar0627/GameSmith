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

const hookSource = (body: string) => `import type { PerspectiveCamera, Scene, Vector3 } from "three";

import type { Coins } from "./coins";
import type { PowerupKind } from "./config";
import type { Fx } from "./fx";
import type { Obstacles } from "./obstacles";
import type { Player } from "./player";
import type { Sound } from "./sound";
import type { Ui } from "./ui";
import type { World } from "./world";

export type HookContext = {
  scene: Scene;
  camera: PerspectiveCamera;
  player: Player;
  obstacles: Obstacles;
  coins: Coins;
  fx: Fx;
  sound: Sound;
  ui: Ui;
  world: World;
  speed(): number;
  setSpeed(metersPerSecond: number): void;
  addScore(points: number): void;
  runTime(): number;
  distance(): number;
  rand(): number;
};

export type Hook = {
  start?(): void;
  update?(dt: number): void;
  coin?(at: Vector3): void;
  powerup?(kind: PowerupKind, at: Vector3): void;
  crash?(reason: string): boolean;
  end?(score: number): void;
  home?(): void;
};

export function createHook(ctx: HookContext): Hook {
${body}
}
`;

const neonHook = hookSource(`  let surge = 0;
  return {
    start() {
      surge = 0;
    },
    update(dt) {
      surge += dt;
      if (surge > 8) {
        surge = 0;
        ctx.world.flash(0.3, "#ff2bd6");
        ctx.addScore(50);
      }
    },
  };`);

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
      [...text("t1", "The world is themed; adding the neon surge."), call("w1", "write_file", { path: "src/game/hook.ts", content: neonHook }), finish("tool-calls")],
      [call("e1", "edit_file", { path: "src/game/theme.ts", edits: [{ find: 'coin: "Coins"', replace: 'coin: "Chips"' }] }), finish("tool-calls")],
      [call("k1", "checkpoint", { label: "Neon rooftops" }), finish("tool-calls")],
      [...text("t2", "Byte the robot cat now dashes across rain-slick neon rooftops; every 8 seconds a surge flashes pink for bonus points."), finish("stop")],
    ]);
    useModel(second.model);
    await createRun("user_a", game.id, { kind: "approve" });
    await Promise.all(running);

    const files = sandbox.files;
    expect(files.get("TEMPLATE.md")).toMatch(/Runner template/);
    expect(files.get("vite.config.ts")).toContain("gamesmith-assets");
    expect(files.get("src/game/obstacles.ts")).toBeTruthy();
    const spec = JSON.parse(files.get("src/game/.theme.json")!);
    expect(spec).toMatchObject({ environment: "neon", time: "night", weather: "rain", hero: "robot", source: "fallback" });
    const theme = files.get("src/game/theme.ts")!;
    expect(theme).toContain('title: "Neon Rooftop Run"');
    expect(theme).toContain('kind: "rain"');
    expect(theme).toContain('"quaternius-robot/robot"');
    expect(theme).toContain('pattern: "grid"');
    expect(theme).toContain('coin: "Chips"');
    expect(theme).not.toContain('"Rail Rush"');
    expect(files.get("src/game/hook.ts")).toContain("surge");
    expect(sandbox.snapshots).toEqual(["v1", "v2"]);
    const versions = await db().select().from(gameVersions).where(eq(gameVersions.gameId, game.id));
    expect(versions.find((v) => v.number === 1)!.filesChanged).toBeGreaterThan(10);
    const shown = (await db().select().from(messages).where(eq(messages.gameId, game.id))).flatMap((m) => m.parts).find((p) => p.type === "plan");
    expect(shown?.type === "plan" && shown.plan.files.map((f) => f.path)).toEqual(expect.arrayContaining(["src/game/theme.ts", "src/game/obstacles.ts"]));
    const afterHook = JSON.stringify(second.model.doStreamCalls[1]!.prompt);
    expect(afterHook).toContain("saved v1 automatically");
    expect(afterHook).toMatch(/Tasks 3\/3/);

    const prompt = JSON.stringify(second.model.doStreamCalls[0]!.prompt);
    expect(prompt).toContain("Runner template: how to make it THIS game");
    expect(prompt).toContain("already re-themed it from the approved brief");
    expect(prompt).toContain("neon world at night, rain");
    expect(prompt).toContain("Do NOT rewrite theme.ts");
    expect(prompt).toContain("### src/game/theme.ts (current");
    expect(prompt).toContain('kind: \\"rain\\"');
    expect(prompt).toContain("src/game/player.ts");
    expect(prompt).toContain("jump(): boolean");
    expect(prompt).toContain("search_assets");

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
