import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";

import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

/**
 * Manual check, skipped by default: one REAL generation on a real model
 * (OpenRouter, platform key) against a sandbox container started from a
 * locally built image (docker exec + fsop.mjs, like the manager does).
 *
 *   docker run -d --name gs-runner-test ... -p 127.0.0.1:3110:5173 gamesmith-sandbox:runner
 *   REAL_RUN=1 REAL_MODEL=openrouter/moonshotai/kimi-k3.1-pro REAL_OPENROUTER_KEY=... npx vitest run tests/templates-real.test.ts
 */
const REAL = !!process.env.REAL_RUN;
const CONTAINER = process.env.REAL_CONTAINER ?? "gs-runner-test";
const PREVIEW = process.env.REAL_PREVIEW ?? "http://127.0.0.1:3110/";
const SHOTS = process.env.REAL_SHOTS ?? "/home/claude/shots/runner/real";

// The test config blanks platform keys; this manual run brings its own.
vi.hoisted(() => {
  if (process.env.REAL_OPENROUTER_KEY) process.env.PLATFORM_OPENROUTER_API_KEY = process.env.REAL_OPENROUTER_KEY;
});

vi.mock("@clerk/nextjs/server", () => ({
  auth: async () => ({ userId: null, orgId: null, redirectToSignIn: () => {} }),
  currentUser: async () => null,
}));

import { db } from "@/lib/db";
import { agentRuns, games, messages } from "@/lib/db/schema";
import { MemoryBus } from "@/lib/server/agent/bus";
import { analyze, inputsFromControls } from "@/lib/server/agent/playtest/analysis";
import { playInBrowser } from "@/lib/server/agent/playtest/browser";
import type { VerifyResult } from "@/lib/server/agent/playtest";
import { setAgentRuntimeForTests } from "@/lib/server/agent/queue";
import { executeRun } from "@/lib/server/agent/runner";
import { createRun } from "@/lib/server/agent/service";
import { getWallet } from "@/lib/server/billing/wallet";
import { SandboxClient } from "@/lib/server/sandbox/client";
import { setSandboxClientForTests } from "@/lib/server/sandbox/service";

import { call, finish, scriptedModel } from "./support/agent";
import { createGame, createUser } from "./support/factories";

function exec(args: string[], input?: Buffer) {
  return execFileSync("docker", ["exec", "-i", CONTAINER, ...args], { input, maxBuffer: 64 * 1024 * 1024 });
}

/** A SandboxClient whose manager is `docker exec` into one container. */
function containerSandbox() {
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const m = /^\/v1\/sandboxes\/([^/]+)(\/[a-z]+)?(?:\/(.*))?$/.exec(url.pathname);
    const action = m?.[2] ?? "";
    const path = m?.[3] ? decodeURIComponent(m[3]) : "";
    const status = { running: true, previewPath: "/", startedAt: 1, lastActive: 1 };
    try {
      if (action === "" || action === "/start") return Response.json(status);
      if (action === "/snapshots") return Response.json({ bytes: 1 });
      if (action === "/files" && !path) return Response.json({ files: JSON.parse(exec(["node", "/opt/gs/fsop.mjs", "list"]).toString()) });
      if (action === "/files" && method === "GET") return new Response(exec(["node", "/opt/gs/fsop.mjs", "read", path]));
      if (action === "/files" && method === "PUT") {
        exec(["node", "/opt/gs/fsop.mjs", "write", path], Buffer.from(await new Response(init?.body).arrayBuffer()));
        return Response.json({ ok: true });
      }
      if (action === "/files" && method === "DELETE") {
        exec(["node", "/opt/gs/fsop.mjs", "delete", path]);
        return Response.json({ ok: true });
      }
    } catch {
      return Response.json({ error: "File not found" }, { status: 404 });
    }
    return Response.json({ error: "Not found" }, { status: 404 });
  };
  return new SandboxClient("http://manager:4100", "token", fetchImpl);
}

let attempt = 0;
async function verify(input: { plan: { controls: { keys: string[]; action: string }[] } | null; label: string }): Promise<VerifyResult> {
  const started = Date.now();
  let typecheck = { ok: true, errors: [] as string[], durationMs: 0 };
  try {
    execFileSync("docker", ["exec", CONTAINER, "sh", "-c", "cd /workspace && /opt/template/node_modules/.bin/tsc --noEmit -p ."], { stdio: "pipe" });
  } catch (error) {
    const out = String((error as { stdout?: Buffer }).stdout ?? "");
    typecheck = { ok: false, errors: out.split("\n").filter((l) => l.includes("error TS")).slice(0, 12), durationMs: 0 };
  }
  await new Promise((r) => setTimeout(r, 2500));
  const run = await playInBrowser({ url: PREVIEW, chromePath: "/usr/bin/google-chrome", inputs: inputsFromControls(input.plan?.controls), timeoutMs: 150_000, viewport: { width: 390, height: 844 } });
  const report = analyze({ ...run.observation, typecheck });
  attempt++;
  mkdirSync(SHOTS, { recursive: true });
  if (run.screenshots.started) writeFileSync(`${SHOTS}/v${attempt}-started.jpg`, run.screenshots.started);
  if (run.screenshots.input) writeFileSync(`${SHOTS}/v${attempt}-input.jpg`, run.screenshots.input);
  console.log("[real] playtest", input.label, report.verdict, report.problems);
  return { report, typecheck, thumbnail: run.thumbnail, screenshots: run.screenshots, durationMs: Date.now() - started };
}

describe.skipIf(!REAL)("runner template, real model (manual)", () => {
  it(
    "builds a re-themed runner from one idea",
    async () => {
      const bus = new MemoryBus();
      const sandbox = containerSandbox();
      setSandboxClientForTests(sandbox);
      await createUser("user_real");
      const game = await createGame("user_real", { modelId: process.env.REAL_MODEL ?? "openrouter/moonshotai/kimi-k3.1-pro", pitch: "neon cyberpunk rooftop runner with a robot cat" });
      await getWallet("user_real");

      // Turn 1 (free): the brief, scripted.
      const brief = {
        title: "Neon Rooftop Run",
        pitch: "A neon cyberpunk rooftop runner: a robot cat dashes across glowing rooftops dodging maglev trains and drones.",
        loop: "endless-runner: switch lanes, jump and roll past maglevs and barriers, grab data chips, outrun the security drone.",
        goal: "Run as far as you can",
        challenge: "Faster every minute",
        controls: [
          { keys: ["Left", "Right"], action: "Change lane" },
          { keys: ["Up"], action: "Jump" },
          { keys: ["Down"], action: "Roll" },
        ],
        world: "Rain-slick rooftops at night under a magenta sky, holograms and neon signs",
        style: "neon-night: magenta and cyan glow",
        feel: "Fast, slick, glowing",
      };
      const first = scriptedModel([[call("b1", "propose_brief", { brief }), finish("tool-calls")]]);
      let pending: Promise<unknown> | null = null;
      setAgentRuntimeForTests({
        bus,
        inline: (runId) => (pending = executeRun(runId, { bus, modelFor: () => first.model, sandbox: () => sandbox, heartbeatMs: 1000, playtest: null })),
      });
      await createRun("user_real", game.id, { kind: "prompt", text: "neon cyberpunk rooftop runner with a robot cat" });
      await pending;

      // Turn 2: the real model builds from the template.
      setAgentRuntimeForTests({
        bus,
        inline: (runId) =>
          (pending = executeRun(runId, {
            bus,
            sandbox: () => sandbox,
            heartbeatMs: 1000,
            verify: (i) => verify(i as never),
            maxSteps: Number(process.env.REAL_MAX_STEPS ?? 16),
            maxFixRounds: 1,
            maxReviewRounds: 0,
          })),
      });
      const { runId } = await createRun("user_real", game.id, { kind: "approve" });
      await pending;

      const [run] = await db().select().from(agentRuns).where(eq(agentRuns.id, runId));
      const [g] = await db().select().from(games).where(eq(games.id, game.id));
      const rows = await db().select().from(messages).where(eq(messages.gameId, game.id));
      const parts = rows.at(-1)?.parts ?? [];
      console.log("[real] run", JSON.stringify({ status: run?.status, steps: run?.steps, inputTokens: run?.inputTokens, outputTokens: run?.outputTokens, version: g?.currentVersion }));
      console.log("[real] tools", parts.flatMap((p) => (p.type === "tool" ? [`${p.tool} ${"path" in p ? (p.path ?? "") : ""}`] : [])).join(" | "));
      console.log("[real] reply", parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join(" ").slice(-600));
      expect(run?.status).toBeTruthy();
    },
    20 * 60_000,
  );
});
