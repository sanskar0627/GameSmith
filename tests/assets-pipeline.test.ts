import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  // Platform Fal key (fake: every Fal request goes to the scripted fake below).
  process.env.PLATFORM_FAL_KEY = "fal-platform-test-key";
});

import { ASSET_SPECS } from "@/lib/assets/catalog";
import { db } from "@/lib/db";
import { agentRuns, gameAssets, runUsage, wallets } from "@/lib/db/schema";
import { holdAssetSparks, settleAssetSparks } from "@/lib/server/assets/billing";
import { setAssetRuntimeForTests } from "@/lib/server/assets/jobs";
import { mp3Duration, sniff } from "@/lib/server/assets/media";
import { AssetError, createGeneration, createUpload, deleteAsset, runGeneration, runUpload, sweepStaleAssets } from "@/lib/server/assets/service";
import { getWallet, InsufficientSparksError } from "@/lib/server/billing/wallet";
import { LocalDiskStorage, setBuildStorageForTests, type BuildStorage } from "@/lib/server/games/storage";
import { saveProviderKey } from "@/lib/server/keys";

import { fakeBlender, fakeFal, fakeSandbox, glbBytes, mp3Bytes, pngBytes } from "./support/assets";
import { createGame, createUser, ledgerMatchesWallet } from "./support/factories";

let storage: BuildStorage;

beforeEach(() => {
  storage = new LocalDiskStorage(mkdtempSync(path.join(tmpdir(), "assets-")));
  setBuildStorageForTests(storage);
});
afterEach(() => {
  setBuildStorageForTests(null);
  setAssetRuntimeForTests(null);
});

async function setup() {
  const user = await createUser("user_assets");
  const game = await createGame(user.id);
  return { user, game };
}

const imageOutput = { images: [{ url: "https://v3.fal.media/files/tex.png" }], has_nsfw_concepts: [false] };

describe("generating with the platform key (sparks)", () => {
  it("makes a texture: holds, calls Fal with the safety checker on, writes WebP into the workspace, charges list price", async () => {
    const { user, game } = await setup();
    const fal = fakeFal({ outputs: { "fal-ai/flux-2/turbo": imageOutput }, files: { "files/tex.png": await pngBytes(1024, 1024) } });
    const sandbox = fakeSandbox();
    const before = await getWallet(user.id);

    const queued = await createGeneration({ ownerId: user.id, gameId: game.id, kind: "texture", prompt: "mossy cobblestones", style: "hand painted, warm" });
    expect(queued).toMatchObject({ status: "queued", path: "public/assets/gen/textures/mossy-cobblestones.webp", model: "fal-ai/flux-2/turbo" });
    const done = await runGeneration(queued.id, { sandbox: sandbox.client, fal: { fetch: fal.fetchImpl, sleep: async () => {} } });

    expect(done.status).toBe("ready");
    expect(done.error).toBeNull();
    // 1024x1024 is 1.05 MP, billed as 2 MP at $0.008: $0.016 = 32 sparks.
    expect(done.costMicroUsd).toBe(16_000);
    expect(done.sparksCharged).toBe(32);
    expect(done.paidWith).toBe("credits");
    expect(fal.submitted).toHaveLength(1);
    expect(fal.submitted[0]!.auth).toBe("Key fal-platform-test-key");
    expect(fal.submitted[0]!.body).toMatchObject({ enable_safety_checker: true, image_size: { width: 1024, height: 1024 }, num_images: 1 });
    expect(String(fal.submitted[0]!.body.prompt)).toContain("mossy cobblestones");
    expect(String(fal.submitted[0]!.body.prompt)).toContain("hand painted, warm");

    const written = sandbox.files.get("public/assets/gen/textures/mossy-cobblestones.webp")!;
    expect(sniff(written)).toBe("webp");
    expect(done.meta).toMatchObject({ width: 1024, height: 1024, thumbnail: true });
    expect(await storage.get(`assets/${game.id}/${done.id}/thumb.webp`)).not.toBeNull();
    expect(await storage.get(`assets/${game.id}/${done.id}/file.webp`)).not.toBeNull();

    const after = await getWallet(user.id);
    expect(before.granted + before.purchased - (after.granted + after.purchased)).toBe(32);
    expect(await ledgerMatchesWallet(user.id)).toBe(true);
    const [usage] = await db().select().from(runUsage).where(eq(runUsage.userId, user.id));
    expect(usage).toMatchObject({ provider: "fal", modelId: "fal/fal-ai/flux-2/turbo", paidWith: "credits", units: 2, unit: "megapixel", costMicroUsd: 16_000, sparksCharged: 32, inputTokens: 0, runId: null });
  });

  it("makes a sound effect and records its real length", async () => {
    const { user, game } = await setup();
    const fal = fakeFal({ outputs: { "elevenlabs/sound-effects/v3": { audio: { url: "https://v3.fal.media/files/coin.mp3" } } }, files: { "files/coin.mp3": mp3Bytes(60) } });
    const sandbox = fakeSandbox();
    const queued = await createGeneration({ ownerId: user.id, gameId: game.id, kind: "sfx", prompt: "bright coin pickup chime", seconds: 1.4 });
    const done = await runGeneration(queued.id, { sandbox: sandbox.client, fal: { fetch: fal.fetchImpl, sleep: async () => {} } });
    expect(done.status).toBe("ready");
    expect(fal.submitted[0]!.body).toMatchObject({ duration_seconds: 1.4, output_format: "mp3_44100_128", enable_safety_checker: true });
    // 2 billed seconds at $0.002.
    expect(done.costMicroUsd).toBe(4_000);
    expect(done.sparksCharged).toBe(8);
    expect((done.meta as { seconds: number }).seconds).toBeCloseTo(1.57, 1);
    expect(sandbox.files.has("public/assets/gen/audio/bright-coin-pickup-chime.mp3")).toBe(true);
  });

  it("runs every 3D model through the Blender worker and lands LODs next to it", async () => {
    const { user, game } = await setup();
    const blender = fakeBlender({ busyTimes: 1 });
    setAssetRuntimeForTests({ blender: blender.deps });
    const fal = fakeFal({
      outputs: { "tripo3d/h3.1/text-to-3d": { model_mesh: { url: "https://v3.fal.media/files/m.glb" }, rendered_image: { url: "https://v3.fal.media/files/r.png" } } },
      files: { "files/m.glb": glbBytes(400_000), "files/r.png": await pngBytes(512, 512) },
    });
    const sandbox = fakeSandbox();
    const queued = await createGeneration({ ownerId: user.id, gameId: game.id, kind: "model", prompt: "chunky delivery robot", name: "Runner hero", height: 1.8, triangles: 8000 });
    const done = await runGeneration(queued.id, { sandbox: sandbox.client, fal: { fetch: fal.fetchImpl, sleep: async () => {} } });

    expect(done.status, done.error ?? "").toBe("ready");
    expect(fal.submitted[0]!.body).toMatchObject({ texture: true, pbr: true, enable_safety_checker: true });
    // The worker was busy once, then took the job with the requested size and budget.
    expect(blender.requests).toHaveLength(2);
    expect(blender.requests[1]).toMatchObject({ format: "glb", bytes: 400_000, options: { targetHeight: 1.8, triangleBudget: 8000, lods: [0.5, 0.2] } });
    expect(blender.requests[1]!.auth).toBe(`Bearer ${"t".repeat(32)}`);
    expect(done.path).toBe("public/assets/gen/models/runner-hero.glb");
    expect(done.extraPaths).toEqual(["public/assets/gen/models/runner-hero.lod1.glb", "public/assets/gen/models/runner-hero.lod2.glb"]);
    for (const p of [done.path!, ...done.extraPaths]) expect(sandbox.files.has(p)).toBe(true);
    expect(done.meta).toMatchObject({ inputTriangles: 30_000, outputTriangles: 12_000, rigged: false, thumbnail: true });
    expect(done.costMicroUsd).toBe(ASSET_SPECS.model.unitPrice);
    expect(done.sparksCharged).toBe(400);
    expect(await ledgerMatchesWallet(user.id)).toBe(true);
  });

  it("charges for a model Fal made even when processing fails (Fal bills it), and says why", async () => {
    const { user, game } = await setup();
    setAssetRuntimeForTests({ blender: fakeBlender({ fail: "The file has no meshes." }).deps });
    const fal = fakeFal({ outputs: { "tripo3d/": { model_mesh: { url: "https://v3.fal.media/files/m.glb" } } }, files: { "files/m.glb": glbBytes(1000) } });
    const queued = await createGeneration({ ownerId: user.id, gameId: game.id, kind: "model", prompt: "a broken thing" });
    const done = await runGeneration(queued.id, { sandbox: fakeSandbox().client, fal: { fetch: fal.fetchImpl, sleep: async () => {} } });
    expect(done.status).toBe("failed");
    expect(done.error).toBe("The file has no meshes.");
    expect(done.sparksCharged).toBe(400);
    const usage = await db().select().from(runUsage).where(eq(runUsage.userId, user.id));
    expect(usage[0]).toMatchObject({ outcome: "failed", sparksCharged: 400 });
    expect(await ledgerMatchesWallet(user.id)).toBe(true);
  });

  it("refuses a processed model still over 2 MB (the workspace limit)", async () => {
    const { user, game } = await setup();
    setAssetRuntimeForTests({ blender: fakeBlender({ glbSize: 2.5 * 1024 * 1024 }).deps });
    const fal = fakeFal({ outputs: { "tripo3d/": { model_mesh: { url: "https://v3.fal.media/files/m.glb" } } }, files: { "files/m.glb": glbBytes(1000) } });
    const queued = await createGeneration({ ownerId: user.id, gameId: game.id, kind: "model", prompt: "an enormous castle" });
    const done = await runGeneration(queued.id, { sandbox: fakeSandbox().client, fal: { fetch: fal.fetchImpl, sleep: async () => {} } });
    expect(done.status).toBe("failed");
    expect(done.error).toMatch(/larger than 2 MB/);
  });

  it("releases the hold when Fal refuses (safety) or fails before making anything", async () => {
    const { user, game } = await setup();
    const before = await getWallet(user.id);
    const unsafe = fakeFal({ outputs: {}, files: {}, submitError: { status: 422, body: { detail: [{ msg: "content policy violation", type: "content_policy_violation" }] } } });
    const q1 = await createGeneration({ ownerId: user.id, gameId: game.id, kind: "icon", prompt: "a scary skull" });
    const d1 = await runGeneration(q1.id, { sandbox: fakeSandbox().client, fal: { fetch: unsafe.fetchImpl, sleep: async () => {} } });
    expect(d1).toMatchObject({ status: "failed", sparksCharged: 0, costMicroUsd: 0 });
    expect(d1.error).toMatch(/safety filter/);

    const flagged = fakeFal({ outputs: { "fal-ai/flux-2": { images: [{ url: "https://v3.fal.media/files/x.png" }], has_nsfw_concepts: [true] } }, files: {} });
    const q2 = await createGeneration({ ownerId: user.id, gameId: game.id, kind: "icon", prompt: "a shield" });
    const d2 = await runGeneration(q2.id, { sandbox: fakeSandbox().client, fal: { fetch: flagged.fetchImpl, sleep: async () => {} } });
    // Fal completed (and billed) but its checker flagged the image: charged, nothing lands.
    expect(d2.status).toBe("failed");
    expect(d2.sparksCharged).toBe(48);

    const after = await getWallet(user.id);
    expect(before.granted + before.purchased - (after.granted + after.purchased)).toBe(48);
    expect(await ledgerMatchesWallet(user.id)).toBe(true);
    expect(await db().select().from(runUsage).where(eq(runUsage.userId, user.id))).toHaveLength(1);
  });

  it("refuses unsafe prompts before anything is held or sent", async () => {
    const { user, game } = await setup();
    await expect(createGeneration({ ownerId: user.id, gameId: game.id, kind: "texture", prompt: "nude figure" })).rejects.toMatchObject({ status: 400, code: "prompt" });
    await expect(createGeneration({ ownerId: user.id, gameId: game.id, kind: "texture", prompt: "a" })).rejects.toBeInstanceOf(AssetError);
    expect(await db().select().from(gameAssets)).toHaveLength(0);
  });

  it("3D generation is off without the Blender worker (images still work)", async () => {
    const { user, game } = await setup();
    await expect(createGeneration({ ownerId: user.id, gameId: game.id, kind: "model", prompt: "a fox" })).rejects.toMatchObject({ status: 503 });
    await expect(createGeneration({ ownerId: user.id, gameId: game.id, kind: "skybox", prompt: "sunset sky" })).resolves.toMatchObject({ status: "queued" });
  });

  it("only the owner can generate (other users get not found)", async () => {
    const { game } = await setup();
    const other = await createUser("user_other");
    await expect(createGeneration({ ownerId: other.id, gameId: game.id, kind: "texture", prompt: "grass" })).rejects.toMatchObject({ name: "GameNotFoundError" });
  });

  it("regenerating keeps the path and retires the old asset once the new one is ready", async () => {
    const { user, game } = await setup();
    const fal = fakeFal({ outputs: { "fal-ai/flux-2/turbo": imageOutput }, files: { "files/tex.png": await pngBytes(800, 800) } });
    const sandbox = fakeSandbox();
    const deps = { sandbox: sandbox.client, fal: { fetch: fal.fetchImpl, sleep: async () => {} } };
    const first = await runGeneration((await createGeneration({ ownerId: user.id, gameId: game.id, kind: "texture", prompt: "lava rock" })).id, deps);
    const second = await runGeneration((await createGeneration({ ownerId: user.id, gameId: game.id, kind: "texture", prompt: "hotter lava rock", replaceId: first.id })).id, deps);
    expect(second.status).toBe("ready");
    expect(second.path).toBe(first.path);
    const rows = await db().select().from(gameAssets).where(eq(gameAssets.gameId, game.id));
    expect(rows.map((r) => r.id)).toEqual([second.id]);
    expect(await storage.get(`assets/${game.id}/${first.id}/thumb.webp`)).toBeNull();
    // Both generations stay in the spending history.
    expect(await db().select().from(runUsage).where(eq(runUsage.userId, user.id))).toHaveLength(2);
  });

  it("deletes an asset's workspace and stored files", async () => {
    const { user, game } = await setup();
    const fal = fakeFal({ outputs: { "fal-ai/flux-2": imageOutput }, files: { "files/tex.png": await pngBytes(2048, 1024) } });
    const sandbox = fakeSandbox();
    const sky = await runGeneration((await createGeneration({ ownerId: user.id, gameId: game.id, kind: "skybox", prompt: "starry night" })).id, { sandbox: sandbox.client, fal: { fetch: fal.fetchImpl, sleep: async () => {} } });
    expect(sky.meta).toMatchObject({ width: 2048, height: 1024 });
    await deleteAsset(user.id, game.id, sky.id, { sandbox: sandbox.client });
    expect(sandbox.files.has(sky.path!)).toBe(false);
    expect(await db().select().from(gameAssets)).toHaveLength(0);
    expect(await storage.get(`assets/${game.id}/${sky.id}/file.webp`)).toBeNull();
  });
});

describe("BYOK", () => {
  it("uses the user's own Fal key and charges no sparks", async () => {
    const { user, game } = await setup();
    await saveProviderKey(user.id, "fal", "fal-user-own-key-1234", { verify: async () => ({ ok: true }) });
    const fal = fakeFal({ outputs: { "fal-ai/flux-2/turbo": imageOutput }, files: { "files/tex.png": await pngBytes() } });
    const done = await runGeneration((await createGeneration({ ownerId: user.id, gameId: game.id, kind: "texture", prompt: "sand dunes" })).id, {
      sandbox: fakeSandbox().client,
      fal: { fetch: fal.fetchImpl, sleep: async () => {} },
    });
    expect(done).toMatchObject({ status: "ready", paidWith: "byok", sparksCharged: 0, costMicroUsd: 16_000 });
    expect(fal.submitted[0]!.auth).toBe("Key fal-user-own-key-1234");
    const [usage] = await db().select().from(runUsage).where(eq(runUsage.userId, user.id));
    expect(usage).toMatchObject({ paidWith: "byok", sparksCharged: 0, costMicroUsd: 16_000 });
  });
});

describe("spark holds", () => {
  it("refuses when the wallet can't cover the asset", async () => {
    const { user, game } = await setup();
    await getWallet(user.id);
    await db().update(wallets).set({ granted: 10, purchased: 0 }).where(eq(wallets.userId, user.id));
    const queued = await createGeneration({ ownerId: user.id, gameId: game.id, kind: "icon", prompt: "a gem" });
    await expect(holdAssetSparks({ userId: user.id, assetId: queued.id, sparks: 48 })).rejects.toBeInstanceOf(InsufficientSparksError);
    const done = await runGeneration(queued.id, { sandbox: fakeSandbox().client, fal: { fetch: fakeFal({ outputs: {}, files: {} }).fetchImpl } });
    expect(done.status).toBe("failed");
    expect(done.error).toMatch(/Not enough sparks/);
  });

  it("takes what the wallet lacks from the agent run's hold, and never returns it to the run", async () => {
    const { user, game } = await setup();
    // A credits run needs a chat platform key; insert the run directly as the runner would have.
    await getWallet(user.id);
    await db().update(wallets).set({ granted: 100, purchased: 0 }).where(eq(wallets.userId, user.id));
    const [run] = await db()
      .insert(agentRuns)
      .values({ gameId: game.id, userId: user.id, modelId: "anthropic/claude-sonnet-5-6", provider: "anthropic", billingMode: "credits", reservedGranted: 500, reservedPurchased: 0 })
      .returning();
    const asset = await createGeneration({ ownerId: user.id, gameId: game.id, kind: "texture", prompt: "ice", runId: run!.id });

    const hold = await holdAssetSparks({ userId: user.id, assetId: asset.id, sparks: 400, runId: run!.id });
    expect(hold).toMatchObject({ granted: 100, purchased: 0, runGranted: 300, runPurchased: 0 });
    const [afterHold] = await db().select().from(agentRuns).where(eq(agentRuns.id, run!.id));
    expect(afterHold!.reservedGranted).toBe(200);
    expect((await getWallet(user.id)).granted).toBe(0);

    // Charge less than held: the unused part goes back to the wallet.
    expect(await settleAssetSparks({ userId: user.id, assetId: asset.id, hold, chargeSparks: 350 })).toBe(350);
    expect((await getWallet(user.id)).granted).toBe(50);
    // Settling twice changes nothing.
    await settleAssetSparks({ userId: user.id, assetId: asset.id, hold, chargeSparks: 0 });
    expect((await getWallet(user.id)).granted).toBe(50);
  });

  it("doesn't touch another user's run", async () => {
    const { user, game } = await setup();
    const other = await createUser("user_two");
    const otherGame = await createGame(other.id);
    await getWallet(user.id);
    await db().update(wallets).set({ granted: 0, purchased: 0 }).where(eq(wallets.userId, user.id));
    const [run] = await db()
      .insert(agentRuns)
      .values({ gameId: otherGame.id, userId: other.id, modelId: "m", provider: "anthropic", billingMode: "credits", reservedGranted: 900 })
      .returning();
    const asset = await createGeneration({ ownerId: user.id, gameId: game.id, kind: "texture", prompt: "ice" });
    await expect(holdAssetSparks({ userId: user.id, assetId: asset.id, sparks: 32, runId: run!.id })).rejects.toBeInstanceOf(InsufficientSparksError);
    const [same] = await db().select().from(agentRuns).where(eq(agentRuns.id, run!.id));
    expect(same!.reservedGranted).toBe(900);
  });

  it("fails assets stuck mid-pipeline and releases their holds", async () => {
    const { user, game } = await setup();
    const before = await getWallet(user.id);
    const asset = await createGeneration({ ownerId: user.id, gameId: game.id, kind: "texture", prompt: "stuck" });
    const hold = await holdAssetSparks({ userId: user.id, assetId: asset.id, sparks: 32 });
    await db().update(gameAssets).set({ status: "generating", meta: { hold } }).where(eq(gameAssets.id, asset.id));
    expect(await sweepStaleAssets(db(), new Date(Date.now() + 21 * 60_000))).toBe(1);
    const [row] = await db().select().from(gameAssets).where(and(eq(gameAssets.id, asset.id)));
    expect(row!.status).toBe("failed");
    const after = await getWallet(user.id);
    expect(after.granted + after.purchased).toBe(before.granted + before.purchased);
    expect(await ledgerMatchesWallet(user.id)).toBe(true);
  });
});

describe("uploads", () => {
  it("checks the real format, re-encodes images and refuses look-alikes", async () => {
    const { user, game } = await setup();
    const sandbox = fakeSandbox();
    const png = await pngBytes(300, 200);
    const asset = await createUpload({ ownerId: user.id, gameId: game.id, kind: "icon", filename: "power_up.png", bytes: png });
    expect(asset).toMatchObject({ source: "uploaded", name: "power up", path: "public/assets/gen/icons/power-up.webp" });
    const done = await runUpload(asset.id, { sandbox: sandbox.client });
    expect(done.status).toBe("ready");
    expect(sniff(sandbox.files.get("public/assets/gen/icons/power-up.webp")!)).toBe("webp");
    expect(done.sparksCharged).toBe(0);

    await expect(
      createUpload({ ownerId: user.id, gameId: game.id, kind: "icon", filename: "evil.png", bytes: new TextEncoder().encode("<script>alert(1)</script>") }),
    ).rejects.toMatchObject({ status: 415 });
    await expect(createUpload({ ownerId: user.id, gameId: game.id, kind: "sfx", filename: "x.mp3", bytes: png })).rejects.toMatchObject({ status: 415 });
  });

  it("puts a small GLB in as-is when there's no Blender worker, and refuses OBJ", async () => {
    const { user, game } = await setup();
    const sandbox = fakeSandbox();
    const glb = glbBytes(10_000);
    const done = await runUpload((await createUpload({ ownerId: user.id, gameId: game.id, kind: "model", filename: "tree.glb", bytes: glb })).id, { sandbox: sandbox.client });
    expect(done).toMatchObject({ status: "ready", path: "public/assets/gen/models/tree.glb" });
    expect(done.meta).toMatchObject({ optimized: false });
    await expect(
      createUpload({ ownerId: user.id, gameId: game.id, kind: "model", filename: "tree.obj", bytes: new TextEncoder().encode("o tree\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n") }),
    ).rejects.toMatchObject({ status: 503 });
  });
});

describe("media helpers", () => {
  it("reads MP3 durations from frame headers", () => {
    expect(mp3Duration(mp3Bytes(100))).toBeCloseTo(2.61, 1);
    expect(mp3Duration(new Uint8Array(100))).toBeNull();
  });
});
