import { readFileSync } from "node:fs";

import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const clerk = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("@clerk/nextjs/server", () => ({
  auth: async () => ({ userId: clerk.userId, orgId: null, redirectToSignIn: () => {} }),
  currentUser: async () => null,
}));

import { GET as locateRoute } from "@/app/api/games/[gameId]/tweaks/locate/route";
import { GET as readRoute, POST as saveRoute } from "@/app/api/games/[gameId]/tweaks/route";
import { db } from "@/lib/db";
import { agentRuns, gameVersions } from "@/lib/db/schema";
import { SandboxClient } from "@/lib/server/sandbox/client";
import { setSandboxClientForTests } from "@/lib/server/sandbox/service";
import type { TunableFile } from "@/lib/tweaks/types";

import { fakeManager, type FakeManager } from "./support/fake-manager";
import { createGame, createUser } from "./support/factories";

let manager: FakeManager;

const TUNABLES = readFileSync("tests/fixtures/games/racer/src/game/tunables.ts", "utf8");
const CONFIG = readFileSync("sandbox/template/files/templates/runner/src/game/config.ts", "utf8");

beforeEach(() => {
  manager = fakeManager();
  manager.state.files.set("src/game/tunables.ts", TUNABLES);
  manager.state.files.set("src/game/config.ts", CONFIG);
  manager.state.files.set("src/game/car.ts", 'export const car = named(new Group(), "car");\n');
  manager.state.files.set("src/kit/tunables.ts", "export function defineTunables(x) { return x; }");
  setSandboxClientForTests(new SandboxClient("http://manager:4100", "manager-token", manager.fetchImpl));
});
afterEach(() => {
  setSandboxClientForTests(null);
  clerk.userId = null;
});

const ctx = (gameId: string) => ({ params: Promise.resolve({ gameId }) });
const post = (body: unknown) =>
  new Request("http://x", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });

async function ownGame() {
  await createUser("user_a");
  await createUser("user_b");
  const game = await createGame("user_a", { title: "Dune Drift" });
  clerk.userId = "user_a";
  return game;
}

describe("tweaks routes", () => {
  it("lists the game's tunables, tunables.ts first, kit excluded", async () => {
    const game = await ownGame();
    const res = await readRoute(new Request("http://x"), ctx(game.id));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { files: TunableFile[]; overrides: object };
    expect(body.files.map((f) => f.path)).toEqual(["src/game/tunables.ts", "src/game/config.ts"]);
    const topSpeed = body.files[0]!.tunables.find((t) => t.path.join(".") === "T.car.topSpeed.value");
    expect(topSpeed).toMatchObject({ kind: "number", value: 32, min: 10, max: 70, livePath: ["T", "car", "topSpeed"] });
    expect(body.overrides).toEqual({});
    const statusChecks = manager.calls.filter((c) => c === `GET /v1/sandboxes/${game.id}`);
    expect(statusChecks.length).toBeLessThanOrEqual(2);
  });

  it("saves values into the source and object changes into the overrides file as one version, no agent run", async () => {
    const game = await ownGame();
    const res = await saveRoute(
      post({
        edits: [
          { file: "src/game/tunables.ts", path: ["T", "car", "topSpeed", "value"], value: 40 },
          { file: "src/game/tunables.ts", path: ["T", "colors", "paint"], value: "#ff0000" },
          { file: "src/game/config.ts", path: ["CONFIG", "speed", "max"], value: 30 },
        ],
        objects: { car: { scale: 1.15, color: "#00ff00" } },
      }),
      ctx(game.id),
    );
    expect(res.status).toBe(201);
    const { version } = (await res.json()) as { version: { version: number; label: string } };
    expect(version).toMatchObject({ version: 1, label: "Tweaked 3 values and 1 object", prompt: "Saved from the tweak panel" });
    expect(manager.state.files.get("src/game/tunables.ts")).toContain("topSpeed: { value: 40, min: 10, max: 70, step: 1 },");
    expect(manager.state.files.get("src/game/tunables.ts")).toContain('paint: "#ff0000",');
    expect(manager.state.files.get("src/game/config.ts")).toContain("    max: 30,");
    expect(JSON.parse(manager.state.files.get("src/gamesmith-overrides.json")!)).toEqual({ car: { scale: 1.15, color: "#00ff00" } });
    expect(manager.state.snapshots.get("v1")?.get("src/game/tunables.ts")).toContain("value: 40");
    expect(await db().select().from(agentRuns).where(eq(agentRuns.gameId, game.id))).toHaveLength(0);

    await saveRoute(post({ objects: { car: { scale: 1.15 } } }), ctx(game.id));
    expect(JSON.parse(manager.state.files.get("src/gamesmith-overrides.json")!).car.scale).toBeCloseTo(1.3225);
    const read = (await (await readRoute(new Request("http://x"), ctx(game.id))).json()) as { overrides: Record<string, unknown> };
    expect(read.overrides).toHaveProperty("car");
    const rows = await db().select().from(gameVersions).where(eq(gameVersions.gameId, game.id));
    expect(rows).toHaveLength(2);
  });

  it("rejects bad edits without writing anything", async () => {
    const game = await ownGame();
    const before = manager.state.files.get("src/game/tunables.ts");
    const cases = [
      { edits: [{ file: "src/game/tunables.ts", path: ["T", "car", "topSpeed", "value"], value: "1; process.exit()" }] },
      { edits: [{ file: "src/kit/tunables.ts", path: ["T", "x"], value: 1 }] },
      { edits: [{ file: "src/game/tunables.ts", path: ["T", "__proto__"], value: 1 }] },
      { edits: [{ file: "../etc/passwd", path: ["T", "x"], value: 1 }] },
      { edits: [{ file: "src/game/tunables.ts", path: ["T", "car", "missing"], value: 1 }] },
      { objects: { car: { scale: 1000 } } },
      { objects: { car: { color: "javascript:alert(1)" } } },
      {},
    ];
    for (const body of cases) {
      const res = await saveRoute(post(body), ctx(game.id));
      expect([400, 404], JSON.stringify(body)).toContain(res.status);
    }
    expect(manager.state.files.get("src/game/tunables.ts")).toBe(before);
    expect(manager.state.files.has("src/gamesmith-overrides.json")).toBe(false);
  });

  it("is owner only and waits for a live agent run", async () => {
    const game = await ownGame();
    clerk.userId = "user_b";
    expect((await readRoute(new Request("http://x"), ctx(game.id))).status).toBe(404);
    expect((await saveRoute(post({ objects: { car: { hidden: true } } }), ctx(game.id))).status).toBe(404);
    clerk.userId = "user_a";
    await db()
      .insert(agentRuns)
      .values({ gameId: game.id, userId: "user_a", modelId: "anthropic/claude-sonnet-5-5", provider: "anthropic", billingMode: "byok", heartbeatAt: new Date() });
    const busy = await saveRoute(post({ objects: { car: { hidden: true } } }), ctx(game.id));
    expect(busy.status).toBe(409);
    expect(manager.state.files.has("src/gamesmith-overrides.json")).toBe(false);
  });

  it("locates an object's source line", async () => {
    const game = await ownGame();
    const res = await locateRoute(new Request("http://x/?name=car"), ctx(game.id));
    expect(await res.json()).toEqual({ location: { file: "src/game/car.ts", line: 1 } });
    const none = await locateRoute(new Request("http://x/?name=nothing-here"), ctx(game.id));
    expect(await none.json()).toEqual({ location: null });
    expect((await locateRoute(new Request("http://x/?name=car&file=/etc/passwd"), ctx(game.id))).status).toBe(400);
  });
});
