/**
 * Token benchmark: replays one realistic 10-turn session (question, brief,
 * first build of 6 files, tweaks, a crash fix, a new feature, more edits)
 * through the agent runner with a scripted model that records every prompt
 * it is sent. Runs only when BENCH_OUT is set; written so the same file also
 * runs against the pre-brain runner (it adapts to the tools it is offered).
 *
 *   BENCH_OUT=/tmp/new.json npx vitest run tests/agent-token-bench.test.ts
 *
 * scripts/brain/bench-report.mts turns two recordings into numbers.
 */
import { readFileSync, writeFileSync } from "node:fs";

import type { LanguageModelV4CallOptions, LanguageModelV4StreamPart } from "@ai-sdk/provider";
import { simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.PLATFORM_ANTHROPIC_API_KEY = "sk-platform-test";
});
vi.mock("@clerk/nextjs/server", () => ({
  auth: async () => ({ userId: null, orgId: null, redirectToSignIn: () => {} }),
  currentUser: async () => null,
}));

import { db } from "@/lib/db";
import { agentRuns, games, messages } from "@/lib/db/schema";
import { MemoryBus } from "@/lib/server/agent/bus";
import { setAgentRuntimeForTests } from "@/lib/server/agent/queue";
import { executeRun } from "@/lib/server/agent/runner";
import { createRun } from "@/lib/server/agent/service";
import { getWallet } from "@/lib/server/billing/wallet";
import { setSandboxClientForTests } from "@/lib/server/sandbox/service";

import { fakeSandbox } from "./support/agent";
import { createGame, createUser } from "./support/factories";

type Chunk = LanguageModelV4StreamPart;
const OUT = process.env.BENCH_OUT;

const fixture = (p: string) => readFileSync(`tests/fixtures/games/${p}`, "utf8");
const usage = (i: number, o: number) => ({
  inputTokens: { total: i, noCache: i, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: o, text: o, reasoning: undefined },
});
const call = (id: string, tool: string, input: unknown): Chunk => ({ type: "tool-call", toolCallId: id, toolName: tool, input: JSON.stringify(input) });
const say = (text: string): Chunk[] => [
  { type: "text-start", id: "t" },
  { type: "text-delta", id: "t", delta: text },
  { type: "text-end", id: "t" },
];
const end = (reason: "stop" | "tool-calls"): Chunk => ({ type: "finish", finishReason: { unified: reason, raw: undefined }, usage: usage(1, 1) });

/** One agent step, given which edit tool this runner offers. */
type Step = (edit: "edit_file" | "replace_text") => Chunk[];

const editCall = (id: string, path: string, find: string, replace: string): Step => (edit) => [
  edit === "edit_file" ? call(id, "edit_file", { path, edits: [{ find, replace }] }) : call(id, "replace_text", { path, find, replace }),
  end("tool-calls"),
];
const tool = (id: string, name: string, input: unknown): Step => () => [call(id, name, input), end("tool-calls")];
const finalText = (text: string): Step => () => [...say(text), end("stop")];

const BRIEF = {
  title: "Sky Garden",
  pitch: "Hop across floating pastel islands, grab every crystal, light the beacon.",
  loop: "platformer: hop between islands, collect crystals, reach the beacon",
  goal: "Collect five crystals and light the beacon",
  challenge: "Gaps, a moving bridge and a timer",
  controls: [
    { keys: ["WASD"], action: "Move" },
    { keys: ["Space"], action: "Jump" },
  ],
  world: "Floating islands in a pastel sky",
  style: "low-poly-pastel: candy islands with rocky undersides",
  feel: "Snappy jumps, bouncy landings",
};

const LEVEL = fixture("platformer/src/game/level.ts");
const PLAYER = fixture("platformer/src/game/player.ts");
const MAIN = fixture("platformer/src/main.ts");

/** The session: each entry is one player turn and the agent's scripted steps. */
const SESSION: { input: Parameters<typeof createRun>[2] | "answer" | "approve"; steps: Step[] }[] = [
  {
    input: { kind: "prompt", text: "A cozy platformer about hopping across floating islands collecting crystals" },
    steps: [
      () => [
        call("ask1", "ask_player", {
          question: "Which camera feels right?",
          options: [
            { id: "third", label: "Third person" },
            { id: "side", label: "Side view" },
          ],
        }),
        end("tool-calls"),
      ],
    ],
  },
  { input: "answer", steps: [() => [...say("Here's the plan."), call("brief1", "propose_brief", { brief: BRIEF }), end("tool-calls")]] },
  {
    input: "approve",
    steps: [
      tool("l1", "list_files", {}),
      tool("r1", "read_file", { path: "src/main.ts" }),
      tool("w1", "write_file", { path: "src/game/level.ts", content: LEVEL }),
      tool("w2", "write_file", { path: "src/game/player.ts", content: PLAYER }),
      tool("w3", "write_file", { path: "src/game/pickups.ts", content: LEVEL.replace(/Level/g, "Pickups") }),
      tool("w4", "write_file", { path: "src/game/hud.ts", content: PLAYER.replace(/Player/g, "HudView") }),
      tool("w5", "write_file", { path: "src/game/audio.ts", content: PLAYER.replace(/Player/g, "Music") }),
      tool("w6", "write_file", { path: "src/main.ts", content: MAIN }),
      tool("c1", "checkpoint", { label: "First playable" }),
      finalText("Sky Garden is live: five crystals across seven islands. Try the moving bridge."),
    ],
  },
  {
    input: { kind: "prompt", text: "Jumps feel too low, make them higher" },
    steps: [
      tool("r2", "read_file", { path: "src/game/player.ts" }),
      editCall("e2", "src/game/player.ts", "this.body.speed = 6.5;", "this.body.speed = 6.5;\n    this.body.jumpSpeed = 14;"),
      tool("c2", "checkpoint", { label: "Higher jumps" }),
      finalText("Jumps are about 30% higher now."),
    ],
  },
  {
    input: { kind: "prompt", text: "It crashed", attachments: [{ kind: "runtime-error", message: "TypeError: Cannot read properties of undefined (reading 'position')\n    at Level.update (level.ts:88)" }] },
    steps: [
      tool("r3", "read_file", { path: "src/game/level.ts" }),
      tool("r4", "read_file", { path: "src/main.ts" }),
      editCall("e3", "src/game/level.ts", 'const flame = this.goal.getObjectByName("flame");', 'const flame = this.goal?.getObjectByName("flame");'),
      tool("c3", "checkpoint", { label: "Crash fixed" }),
      finalText("The beacon was read before it existed. Fixed."),
    ],
  },
  {
    input: { kind: "prompt", text: "Add a few bees that patrol and knock you back" },
    steps: [
      tool("r5", "read_file", { path: "src/main.ts" }),
      tool("r6", "read_file", { path: "src/game/level.ts" }),
      tool("w7", "write_file", { path: "src/game/bees.ts", content: PLAYER.replace(/Player/g, "Bees") }),
      editCall("e4", "src/main.ts", 'import { Player } from "./game/player";', 'import { Bees } from "./game/bees";\nimport { Player } from "./game/player";'),
      editCall("e5", "src/main.ts", "const bursts = new Bursts(game.scene, palette.glow);", "const bursts = new Bursts(game.scene, palette.glow);\nconst bees = new Bees(game.scene, palette, level.spawn);"),
      tool("c4", "checkpoint", { label: "Patrolling bees" }),
      finalText("Three bees patrol the middle islands now."),
    ],
  },
  {
    input: { kind: "prompt", text: "Make the sky more purple at dusk" },
    steps: [
      tool("r7", "read_file", { path: "src/main.ts" }),
      editCall("e6", "src/main.ts", 'const game = createGame({ background: "#bfe6ff" });', 'const game = createGame({ background: "#b9a7ff" });'),
      tool("c5", "checkpoint", { label: "Dusk sky" }),
      finalText("Dusk purple sky."),
    ],
  },
  {
    input: { kind: "prompt", text: "Show the best time on the win screen" },
    steps: [
      tool("r8", "read_file", { path: "src/main.ts" }),
      editCall("e7", "src/main.ts", "flow.win(`Beacon lit in ${elapsed.toFixed(1)} s`);", "flow.win(`Beacon lit in ${elapsed.toFixed(1)} s (best ${best()})`);"),
      tool("c6", "checkpoint", { label: "Best time" }),
      finalText("The win screen shows your best time."),
    ],
  },
  {
    input: { kind: "prompt", text: "Crystals should sparkle more" },
    steps: [
      tool("r9", "read_file", { path: "src/game/level.ts" }),
      editCall("e8", "src/game/level.ts", "emissiveIntensity: 0.6", "emissiveIntensity: 1.1"),
      tool("c7", "checkpoint", { label: "Sparklier crystals" }),
      finalText("Crystals glow brighter."),
    ],
  },
  {
    input: { kind: "prompt", text: "Add a second, harder level after the first" },
    steps: [
      tool("r10", "read_file", { path: "src/game/level.ts" }),
      tool("r11", "read_file", { path: "src/main.ts" }),
      tool("w8", "write_file", { path: "src/game/level2.ts", content: LEVEL.replace(/Level/g, "LevelTwo") }),
      editCall("e9", "src/main.ts", 'import { Level } from "./game/level";', 'import { Level } from "./game/level";\nimport { LevelTwo } from "./game/level2";'),
      tool("c8", "checkpoint", { label: "Level two" }),
      finalText("Level two unlocks after the beacon."),
    ],
  },
];

/** BENCH_REPEAT=n replays the small-edit turns n more times (long-session scaling). */
const REPEAT = Number(process.env.BENCH_REPEAT ?? 0);
for (let r = 0; r < REPEAT; r++) SESSION.push(...SESSION.slice(3, 10).map((t) => ({ ...t })));

type Recorded = { turn: number; step: number; prompt: LanguageModelV4CallOptions["prompt"]; tools: unknown };

describe.skipIf(!OUT)("token benchmark session", () => {
  it("records every prompt", async () => {
    const recorded: Recorded[] = [];
    let turn = 0;
    let stepInTurn = 0;
    const model = new MockLanguageModelV4({
      doStream: async (options) => {
        const names = (options.tools ?? []).map((t) => ("name" in t ? t.name : ""));
        const edit = names.includes("edit_file") ? "edit_file" : "replace_text";
        recorded.push({ turn, step: stepInTurn, prompt: options.prompt, tools: options.tools });
        const steps = SESSION[turn]!.steps;
        const chunks = steps[Math.min(stepInTurn, steps.length - 1)]!(edit);
        stepInTurn++;
        return { stream: simulateReadableStream<Chunk>({ chunks, chunkDelayInMs: null, initialDelayInMs: null }) };
      },
    });
    const sandbox = fakeSandbox({ "package.json": "{}", "index.html": "<title>Game</title>", "src/main.ts": "// starter\nstart();\n" });
    setSandboxClientForTests(sandbox.client);
    const bus = new MemoryBus();
    let running: Promise<unknown> = Promise.resolve();
    const passing = async () => ({
      report: { verdict: "pass" as const, checks: [], problems: [] },
      typecheck: { ok: true, errors: [], durationMs: 0 },
      thumbnail: null,
      screenshots: { started: null, input: null },
      durationMs: 0,
    });
    setAgentRuntimeForTests({
      bus,
      inline: (runId) => (running = executeRun(runId, { bus, modelFor: () => model, sandbox: () => sandbox.client, verify: passing, playtest: null } as never)),
    });
    let owner = "user_bench";
    await createUser("user_bench");
    await getWallet("user_bench");
    const game = await createGame("user_bench", { title: "Sky Garden", pitch: SESSION[0]!.input && typeof SESSION[0]!.input === "object" && "text" in SESSION[0]!.input ? SESSION[0]!.input.text : "" });

    for (turn = 0; turn < SESSION.length; turn++) {
      stepInTurn = 0;
      const spec = SESSION[turn]!.input;
      let input: Parameters<typeof createRun>[2];
      if (spec === "answer") input = { kind: "answer", askId: "ask1", value: "Third person" };
      else if (spec === "approve") input = { kind: "approve" };
      else input = spec;
      // Long sessions would hit the per-user start limit (30 per 10 min): hand the game to a fresh owner.
      if (turn > 0 && turn % 25 === 0) {
        owner = `user_bench_${turn}`;
        await createUser(owner);
        await getWallet(owner);
        await db().update(games).set({ ownerId: owner }).where(eq(games.id, game.id));
      }
      await createRun(owner, game.id, input);
      await running;
      const [run] = await db().select().from(agentRuns).where(eq(agentRuns.gameId, game.id)).orderBy(agentRuns.createdAt).then((r) => r.slice(-1));
      expect(run?.status).toBe("settled");
    }
    const [g] = await db().select().from(games).where(eq(games.id, game.id));
    const thread = await db().select().from(messages).where(eq(messages.gameId, game.id));
    writeFileSync(OUT!, JSON.stringify({ versions: g?.currentVersion, messages: thread.length, calls: recorded }));
    expect(g?.currentVersion).toBe(8 + REPEAT * 7);
    setAgentRuntimeForTests(null);
    setSandboxClientForTests(null);
  }, 300_000);
});
