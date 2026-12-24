import { readFileSync } from "node:fs";

import { afterEach, describe, expect, it, vi } from "vitest";

import { KIT_DOCS, KIT_EXPORTS } from "@/lib/server/agent/prompt";
import { aabb, overlapsAABB, penetrationAABB, PlatformerBody, raycastDown, SpatialHash, World } from "@/sandbox/template/files/src/kit/physics";

describe("kit physics", () => {
  it("detects and resolves box overlaps", () => {
    const a = aabb(0, 0, 0, 2, 2, 2);
    const b = aabb(1.5, 0, 0, 2, 2, 2);
    expect(overlapsAABB(a, b)).toBe(true);
    expect(penetrationAABB(a, b)).toEqual({ x: -0.5, y: 0, z: 0 });
    expect(penetrationAABB(a, aabb(5, 0, 0, 1, 1, 1))).toBeNull();
    expect(raycastDown([aabb(0, 0, 0, 4, 1, 4), aabb(0, 3, 0, 2, 1, 2)], 0, 0, 10)!.y).toBe(3.5);
    expect(raycastDown([aabb(0, 3, 0, 2, 1, 2)], 0, 0, 3)).toBeNull();
  });

  it("lands a platformer body, jumps with coyote time and buffering", () => {
    const floor = aabb(0, -0.5, 0, 20, 1, 20);
    const body = new PlatformerBody(0, 3, 0);
    let landed = 0;
    body.onLand = () => landed++;
    for (let i = 0; i < 120; i++) body.step(1 / 60, [floor]);
    expect(body.grounded).toBe(true);
    expect(body.position.y).toBeCloseTo(0.6, 2);
    expect(landed).toBe(1);
    body.jump();
    body.step(1 / 60, [floor]);
    expect(body.velocity.y).toBeGreaterThan(10);
    // Walk off a ledge, then jump within coyote time.
    const ledge = aabb(0, -0.5, 0, 2, 1, 2);
    const walker = new PlatformerBody(0, 0.6, 0);
    walker.step(1 / 60, [ledge]);
    walker.position.x = 1.5;
    walker.step(1 / 60, [ledge]);
    expect(walker.grounded).toBe(false);
    walker.jump();
    walker.step(1 / 60, [ledge]);
    expect(walker.velocity.y).toBeGreaterThan(10);
  });

  it("stops a body at a wall", () => {
    const wall = aabb(2, 1, 0, 1, 4, 4);
    const floor = aabb(0, -0.5, 0, 20, 1, 20);
    const body = new PlatformerBody(0, 0.6, 0);
    for (let i = 0; i < 120; i++) {
      body.move({ x: 1, y: 0 }, 1 / 60);
      body.step(1 / 60, [floor, wall]);
    }
    expect(body.position.x).toBeLessThanOrEqual(1.5 - 0.4 + 1e-6);
    expect(body.grounded).toBe(true);
  });

  it("settles rigid bodies on the ground and puts them to sleep", () => {
    const world = new World();
    world.add({ shape: "box", position: { x: 0, y: -0.5, z: 0 }, half: { x: 10, y: 0.5, z: 10 }, mass: 0 });
    const ball = world.add({ shape: "sphere", position: { x: 0, y: 4, z: 0 }, radius: 0.5 });
    const crate = world.add({ shape: "box", position: { x: 3, y: 2, z: 0 }, half: { x: 0.5, y: 0.5, z: 0.5 } });
    let contacts = 0;
    world.onContact = () => contacts++;
    for (let i = 0; i < 300; i++) world.step(1 / 60);
    expect(ball.position.y).toBeCloseTo(0.5, 1);
    expect(crate.position.y).toBeCloseTo(0.5, 1);
    expect(ball.sleeping && crate.sleeping).toBe(true);
    expect(contacts).toBeGreaterThan(0);
  });

  it("transfers momentum between spheres", () => {
    const world = new World();
    world.gravity = { x: 0, y: 0, z: 0 };
    const a = world.add({ shape: "sphere", position: { x: 0, y: 0, z: 0 }, velocity: { x: 5, y: 0, z: 0 }, restitution: 1, friction: 0 });
    const b = world.add({ shape: "sphere", position: { x: 1.5, y: 0, z: 0 }, restitution: 1, friction: 0 });
    for (let i = 0; i < 30; i++) world.step(1 / 60);
    expect(b.velocity.x).toBeGreaterThan(3);
    expect(a.velocity.x).toBeLessThan(1);
  });

  it("queries a spatial hash by neighbourhood", () => {
    const hash = new SpatialHash<string>(2);
    hash.insert("near", 1, 1);
    hash.insert("far", 50, 50);
    expect(hash.query(0, 0, 2)).toEqual(["near"]);
  });
});

describe("kit docs stay in sync with the kit", () => {
  it("documents exactly what src/kit/index.ts exports", () => {
    const index = readFileSync("sandbox/template/files/src/kit/index.ts", "utf8");
    const exported = new Set<string>();
    for (const m of index.matchAll(/export\s*\{([^}]+)\}/g)) {
      for (const piece of m[1]!.split(",")) {
        const name = piece.replace(/\btype\b/, "").trim();
        if (name) exported.add(name);
      }
    }
    expect([...exported].sort()).toEqual([...KIT_EXPORTS].sort());
    // Every runtime export is mentioned in the prompt's kit reference.
    const types = new Set(["Game", "GameOptions", "Telemetry", "TouchLayout", "FlowState", "FlowOptions", "HudTheme", "FollowOptions", "AABB", "Body", "Contact", "Vec3", "Post", "PostOptions", "TerrainOptions", "Harmony", "Palette", "Pattern", "Model", "ModelOptions", "QualityTier", "BodyOptions", "Character", "CharacterOptions", "JointOptions", "Physics", "PhysicsBody", "RayHit", "ShapeSpec", "AnimationOptions", "Grade", "PipelineOptions", "RenderPipeline", "SkyOptions", "ChunkOptions", "InstanceSpec", "IconName", "MenuItem", "UiTheme"]);
    for (const name of KIT_EXPORTS) if (!types.has(name)) expect(KIT_DOCS, name).toContain(name);
  });
});

describe("kit sync", () => {
  it("ships a version marker that matches the kit", async () => {
    const { localKit } = await import("@/lib/server/agent/kit-sync");
    const marker = JSON.parse(readFileSync("sandbox/template/files/src/kit/version.json", "utf8")) as { version: string };
    // Run `npx tsx --conditions=react-server scripts/brain/kit-version.mts` after editing the kit.
    expect(marker.version).toBe(localKit()!.version);
  });

  it("bundles the kit for servers without the sandbox folder", async () => {
    const { localKit } = await import("@/lib/server/agent/kit-sync");
    const bundle = JSON.parse(readFileSync("lib/server/agent/kit.generated.json", "utf8")) as { version: string; files: unknown[] };
    // Run `npx tsx --conditions=react-server scripts/brain/kit-version.mts` after editing the kit.
    expect(bundle).toEqual(localKit());
  });

  it("falls back to the bundle when the template folder isn't there", async () => {
    vi.resetModules();
    vi.stubEnv("PLAYTEST_TEMPLATE_DIR", "/nonexistent/template");
    try {
      const { localKit } = await import("@/lib/server/agent/kit-sync");
      const kit = localKit();
      expect(kit?.files.length).toBeGreaterThan(10);
      expect(kit?.files.some((f) => f.path === "src/kit/storage.ts")).toBe(true);
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  it("rewrites an outdated kit once, then leaves it alone", async () => {
    const { syncKit, localKit, KIT_VERSION_FILE } = await import("@/lib/server/agent/kit-sync");
    const { fakeSandbox } = await import("./support/agent");
    const sandbox = fakeSandbox({ "package.json": "{}", "src/kit/index.ts": "export {};" });
    await sandbox.client.start("g1");
    const kit = localKit()!;
    expect(await syncKit(sandbox.client, "g1")).toBe(kit.files.length + 1);
    expect(sandbox.files.get("src/kit/index.ts")).toBe(kit.files.find((f) => f.path === "src/kit/index.ts")!.content);
    expect(JSON.parse(sandbox.files.get(KIT_VERSION_FILE)!).version).toBe(kit.version);
    expect(await syncKit(sandbox.client, "g1")).toBe(0);
  });
});

describe("kit storage in sandboxed iframes", () => {
  const g = globalThis as { window?: unknown };
  afterEach(() => {
    delete g.window;
    vi.resetModules();
  });

  it("replaces a localStorage that throws (opaque origin) with one in memory", async () => {
    // The workspace preview and the play page run games with an opaque origin,
    // where even reading window.localStorage throws a SecurityError.
    const win: Record<string, unknown> = {};
    for (const name of ["localStorage", "sessionStorage"]) {
      Object.defineProperty(win, name, {
        configurable: true,
        get() {
          throw new DOMException("The document is sandboxed and lacks the 'allow-same-origin' flag.", "SecurityError");
        },
      });
    }
    g.window = win;
    await import("@/sandbox/template/files/src/kit/storage");
    const storage = win.localStorage as Storage;
    storage.setItem("best", "12");
    expect(storage.getItem("best")).toBe("12");
    expect(storage.length).toBe(1);
    expect(storage.getItem("missing")).toBeNull();
    expect((win.sessionStorage as Storage).getItem("x")).toBeNull();
  });

  it("leaves a working localStorage alone", async () => {
    const real = { getItem: () => "real" };
    const win: Record<string, unknown> = { localStorage: real, sessionStorage: real };
    g.window = win;
    await import("@/sandbox/template/files/src/kit/storage");
    expect(win.localStorage).toBe(real);
  });

  it("is loaded by the kit before anything else", () => {
    const index = readFileSync("sandbox/template/files/src/kit/index.ts", "utf8");
    expect(index.indexOf('import "./storage"')).toBeGreaterThan(-1);
    expect(index.indexOf('import "./storage"')).toBeLessThan(index.search(/^export /m));
  });
});
