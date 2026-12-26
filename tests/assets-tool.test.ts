import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.PLATFORM_FAL_KEY = "fal-platform-test-key";
});

const clerk = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("@clerk/nextjs/server", () => ({
  auth: async () => ({ userId: clerk.userId, orgId: null, redirectToSignIn: () => {} }),
  currentUser: async () => null,
}));

import { GET as fileRoute } from "@/app/api/games/[gameId]/assets/[assetId]/[file]/route";
import { DELETE as deleteRoute, GET as oneRoute } from "@/app/api/games/[gameId]/assets/[assetId]/route";
import { GET as listRoute, POST as generateRoute } from "@/app/api/games/[gameId]/assets/route";
import { POST as uploadRoute } from "@/app/api/games/[gameId]/assets/upload/route";
import { ASSET_RUN_LIMITS } from "@/lib/assets/catalog";
import { sparksForCost } from "@/lib/billing/pricing";
import { db } from "@/lib/db";
import { gameAssets } from "@/lib/db/schema";
import { generateAssetTool } from "@/lib/server/agent/generate-asset-tool";
import { agentTools } from "@/lib/server/agent/tools";
import { setAssetRuntimeForTests } from "@/lib/server/assets/jobs";
import { runAssetJob } from "@/lib/server/assets/service";
import { LocalDiskStorage, setBuildStorageForTests } from "@/lib/server/games/storage";
import type { AssetPart } from "@/lib/workspace/types";

import { fakeFal, fakeSandbox, pngBytes } from "./support/assets";
import { createGame, createUser } from "./support/factories";

beforeEach(() => {
  setBuildStorageForTests(new LocalDiskStorage(mkdtempSync(path.join(tmpdir(), "assets-tool-"))));
});
afterEach(() => {
  setBuildStorageForTests(null);
  setAssetRuntimeForTests(null);
  clerk.userId = null;
});

type Exec = (input: Record<string, unknown>, options: { toolCallId: string; messages: []; context: undefined }) => Promise<Record<string, unknown>>;

async function harness() {
  const user = await createUser("user_tool");
  const game = await createGame(user.id);
  const parts: AssetPart[] = [];
  const sandbox = fakeSandbox();
  const fal = fakeFal({
    outputs: { "fal-ai/flux-2": { images: [{ url: "https://v3.fal.media/files/t.png" }] } },
    files: { "files/t.png": await pngBytes(1024, 1024) },
  });
  const tool = generateAssetTool({
    ownerId: user.id,
    gameId: game.id,
    runId: null as unknown as string,
    artDirection: () => "chunky low-poly, warm sunset palette",
    pushPart: (p) => parts.push(p) - 1,
    setPart: (i, p) => {
      parts[i] = p;
    },
    pipeline: { sandbox: sandbox.client, fal: { fetch: fal.fetchImpl, sleep: async () => {} } },
  });
  const exec = (input: Record<string, unknown>, id = "call-1") => (tool.execute as unknown as Exec)(input, { toolCallId: id, messages: [], context: undefined });
  return { user, game, parts, sandbox, fal, tool, exec };
}

describe("generate_asset tool", () => {
  it("validates its input", async () => {
    const { tool } = await harness();
    const schema = tool.inputSchema as unknown as { safeParse: (v: unknown) => { success: boolean } };
    expect(schema.safeParse({ kind: "texture", prompt: "grass" }).success).toBe(true);
    expect(schema.safeParse({ kind: "video", prompt: "grass" }).success).toBe(false);
    expect(schema.safeParse({ kind: "texture", prompt: "" }).success).toBe(false);
    expect(schema.safeParse({ kind: "model", prompt: "x".repeat(601) }).success).toBe(false);
    expect(schema.safeParse({ kind: "sfx", prompt: "boom", seconds: 120 }).success).toBe(false);
    expect(schema.safeParse({ kind: "model", prompt: "tree", triangles: 1_000_000 }).success).toBe(false);
  });

  it("shows the estimate in the chat, then the result, and tells Smith how to load it", async () => {
    const { exec, parts, fal, sandbox } = await harness();
    const result = await exec({ kind: "texture", prompt: "cracked desert ground", name: "desert floor" });
    expect(result).toMatchObject({ ok: true, path: "public/assets/gen/textures/desert-floor.webp", url: "/assets/gen/textures/desert-floor.webp" });
    expect(String(result.howToUse)).toContain("RepeatWrapping");
    expect(parts).toHaveLength(1);
    expect(parts[0]).toMatchObject({ type: "asset", id: "call-1", kind: "texture", state: "done", estimate: { sparks: sparksForCost(16_000), costMicroUsd: 16_000, paidWith: "credits" }, charged: sparksForCost(16_000) });
    expect(String(fal.submitted[0]!.body.prompt)).toContain("warm sunset palette");
    expect(sandbox.files.has("public/assets/gen/textures/desert-floor.webp")).toBe(true);
  });

  it("says 3D is unavailable without the Blender worker, without spending", async () => {
    const { exec, parts, fal } = await harness();
    const result = await exec({ kind: "model", prompt: "a fox" });
    expect(result).toMatchObject({ ok: false, unavailable: true });
    expect(String(result.message)).toMatch(/asset library/);
    expect(parts).toHaveLength(0);
    expect(fal.submitted).toHaveLength(0);
  });

  it("caps assets per turn", async () => {
    const { exec, fal } = await harness();
    for (let i = 0; i < ASSET_RUN_LIMITS.maxAssets; i++) {
      expect(await exec({ kind: "icon", prompt: `gem number ${i}` }, `c${i}`)).toMatchObject({ ok: true });
    }
    const over = await exec({ kind: "icon", prompt: "one more gem" }, "last");
    expect(over).toMatchObject({ ok: false, limit: true });
    expect(fal.submitted).toHaveLength(ASSET_RUN_LIMITS.maxAssets);
  });

  it("returns refusals as results (not tool errors) with a reason", async () => {
    const { exec, parts } = await harness();
    const result = await exec({ kind: "texture", prompt: "nude beach" });
    expect(result).toMatchObject({ ok: false });
    expect(String(result.message)).toMatch(/suitable for everyone/);
    expect(parts[0]).toMatchObject({ state: "error" });
  });

  it("is only registered when the run passes asset deps", () => {
    const base = { gameId: "g", sandbox: fakeSandbox().client, checkpoint: async () => ({ saved: false as const, problems: [], attempt: 1, note: "" }) };
    expect("generate_asset" in agentTools(base)).toBe(false);
  });
});

describe("asset routes", () => {
  const ctx = (gameId: string) => ({ params: Promise.resolve({ gameId }) });
  const actx = (gameId: string, assetId: string, file?: string) => ({ params: Promise.resolve({ gameId, assetId, file: file ?? "" }) });

  it("hide everything from anyone but the owner (404)", async () => {
    const owner = await createUser("user_owner");
    const game = await createGame(owner.id);
    await createUser("user_stranger");
    for (const who of [null, "user_stranger"]) {
      clerk.userId = who;
      expect((await listRoute(new Request("http://x"), ctx(game.id))).status).toBe(404);
      expect((await generateRoute(new Request("http://x", { method: "POST", body: JSON.stringify({ kind: "texture", prompt: "grass" }) }), ctx(game.id))).status).toBe(404);
    }
  });

  it("generate (202), poll, serve the thumbnail and file, delete", async () => {
    const owner = await createUser("user_owner2");
    const game = await createGame(owner.id);
    clerk.userId = owner.id;
    const sandbox = fakeSandbox();
    const fal = fakeFal({ outputs: { "fal-ai/flux-2": { images: [{ url: "https://v3.fal.media/files/t.png" }] } }, files: { "files/t.png": await pngBytes(512, 512) } });
    const jobs: Promise<unknown>[] = [];
    setAssetRuntimeForTests({ inline: async ({ assetId }) => void jobs.push(runAssetJob(assetId, { sandbox: sandbox.client, fal: { fetch: fal.fetchImpl, sleep: async () => {} } })) });

    const list = await (await listRoute(new Request("http://x"), ctx(game.id))).json();
    expect(list.availability).toMatchObject({ mode: "credits", blender: false });
    expect(list.availability.kinds.model.available).toBe(false);
    expect(list.estimates.icon).toMatchObject({ sparks: sparksForCost(24_000) });

    const bad = await generateRoute(new Request("http://x", { method: "POST", body: JSON.stringify({ kind: "texture" }) }), ctx(game.id));
    expect(bad.status).toBe(400);
    const res = await generateRoute(new Request("http://x", { method: "POST", body: JSON.stringify({ kind: "icon", prompt: "a golden key" }) }), ctx(game.id));
    expect(res.status).toBe(202);
    const { asset } = await res.json();
    expect(asset).toMatchObject({ status: "queued", kind: "icon" });
    await Promise.all(jobs);

    const one = await (await oneRoute(new Request("http://x"), actx(game.id, asset.id))).json();
    expect(one.asset).toMatchObject({ status: "ready", hasThumbnail: true, sparksCharged: sparksForCost(24_000) });
    const thumb = await fileRoute(new Request("http://x"), actx(game.id, asset.id, "thumb"));
    expect(thumb.status).toBe(200);
    expect(thumb.headers.get("content-type")).toBe("image/webp");
    expect(thumb.headers.get("content-security-policy")).toContain("sandbox");
    const file = await fileRoute(new Request("http://x?download"), actx(game.id, asset.id, "file"));
    expect(file.headers.get("content-disposition")).toContain("golden-key.webp");
    expect((await fileRoute(new Request("http://x"), actx(game.id, asset.id, "../etc"))).status).toBe(404);

    expect((await deleteRoute(new Request("http://x", { method: "DELETE" }), actx(game.id, asset.id))).status).toBe(204);
    expect(await db().select().from(gameAssets)).toHaveLength(0);
  });

  it("uploads: checks kind and size, then processes", async () => {
    const owner = await createUser("user_owner3");
    const game = await createGame(owner.id);
    clerk.userId = owner.id;
    const jobs: Promise<unknown>[] = [];
    const sandbox = fakeSandbox();
    setAssetRuntimeForTests({ inline: async ({ assetId }) => void jobs.push(runAssetJob(assetId, { sandbox: sandbox.client })) });
    const form = new FormData();
    form.set("kind", "texture");
    form.set("file", new File([(await pngBytes(256, 256)) as BlobPart], "brick wall.png", { type: "image/png" }));
    const res = await uploadRoute(new Request("http://x", { method: "POST", body: form }), ctx(game.id));
    expect(res.status).toBe(202);
    await Promise.all(jobs);
    expect(sandbox.files.has("public/assets/gen/textures/brick-wall.webp")).toBe(true);

    const noKind = new FormData();
    noKind.set("file", new File(["x"], "x.png"));
    expect((await uploadRoute(new Request("http://x", { method: "POST", body: noKind }), ctx(game.id))).status).toBe(400);
  });
});
