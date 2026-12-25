import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import * as fc from "fast-check";
import { afterAll, describe, expect, it } from "vitest";

import { aabb, overlapsAABB, penetrationAABB, raycastDown } from "@/sandbox/template/files/src/kit/physics";
import { pick, Pool, rng } from "@/sandbox/template/files/src/kit/random";
import { cellSeed } from "@/sandbox/template/files/src/kit/scale";
import { normalizeFilePath } from "@/lib/server/sandbox/service";

const RUNS = { numRuns: 2000 };
const coord = fc.double({ min: -1000, max: 1000, noNaN: true });
const size = fc.double({ min: 0.01, max: 50, noNaN: true });
const box = fc.tuple(coord, coord, coord, size, size, size).map(([x, y, z, a, b, c]) => aabb(x, y, z, a, b, c));

describe("kit pure helpers", () => {
  it("rng is deterministic per seed and stays in [0, 1)", async () => {
    await fc.assert(
      fc.property(fc.integer(), (seed) => {
        const a = rng(seed);
        const b = rng(seed);
        for (let i = 0; i < 50; i++) {
          const v = a();
          expect(v).toBe(b());
          expect(v).toBeGreaterThanOrEqual(0);
          expect(v).toBeLessThan(1);
        }
      }),
      RUNS,
    );
  });

  it("pick always returns a member", async () => {
    await fc.assert(
      fc.property(fc.integer(), fc.array(fc.integer(), { minLength: 1, maxLength: 20 }), (seed, items) => {
        const r = rng(seed);
        for (let i = 0; i < 20; i++) expect(items).toContain(pick(r, items));
      }),
      RUNS,
    );
  });

  it("Pool never hands out more than max and release is idempotent", async () => {
    await fc.assert(
      fc.property(fc.nat({ max: 10 }), fc.array(fc.oneof(fc.constant("get" as const), fc.nat({ max: 15 })), { maxLength: 60 }), (max, ops) => {
        let made = 0;
        const pool = new Pool(() => ({ id: made++ }), () => {}, max);
        const held: { id: number }[] = [];
        for (const op of ops) {
          if (op === "get") {
            const item = pool.get();
            if (item) held.push(item);
          } else if (held.length) {
            const item = held[op % held.length]!;
            pool.release(item);
            pool.release(item);
            held.splice(held.indexOf(item), 1);
          }
          expect(pool.active.size).toBeLessThanOrEqual(max);
          expect(pool.active.size).toBe(held.length);
        }
      }),
      RUNS,
    );
  });

  it("overlap is symmetric and the penetration vector separates the boxes", async () => {
    await fc.assert(
      fc.property(box, box, (a, b) => {
        expect(overlapsAABB(a, b)).toBe(overlapsAABB(b, a));
        const p = penetrationAABB(a, b);
        if (!p) return;
        expect(overlapsAABB(a, b)).toBe(true);
        const moved = { center: { x: a.center.x + p.x * 1.0001, y: a.center.y + p.y * 1.0001, z: a.center.z + p.z * 1.0001 }, half: a.half };
        expect(penetrationAABB(moved, b)).toBeNull();
      }),
      RUNS,
    );
  });

  it("raycastDown finds the highest top at or below the start", async () => {
    await fc.assert(
      fc.property(fc.array(box, { maxLength: 12 }), coord, coord, coord, (boxes, x, z, fromY) => {
        const hit = raycastDown(boxes, x, z, fromY);
        const under = boxes.filter((b) => Math.abs(x - b.center.x) <= b.half.x && Math.abs(z - b.center.z) <= b.half.z && b.center.y + b.half.y <= fromY + 1e-6);
        if (!under.length) expect(hit).toBeNull();
        else expect(hit?.y).toBe(Math.max(...under.map((b) => b.center.y + b.half.y)));
      }),
      RUNS,
    );
  });

  it("cellSeed is a deterministic uint32", async () => {
    await fc.assert(
      fc.property(fc.integer(), fc.integer(), fc.integer(), (x, z, salt) => {
        const s = cellSeed(x, z, salt);
        expect(Number.isInteger(s) && s >= 0 && s <= 0xffffffff).toBe(true);
        expect(cellSeed(x, z, salt)).toBe(s);
      }),
      RUNS,
    );
  });
});

const FSOP = join(process.cwd(), "sandbox/template/fsop.mjs");
const root = mkdtempSync(join(tmpdir(), "gs-fsop-"));
const outside = mkdtempSync(join(tmpdir(), "gs-fsop-outside-"));
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(outside, { recursive: true, force: true });
});

function fsop(args: string[], input?: Buffer) {
  const r = spawnSync("node", [FSOP, ...args], { env: { ...process.env, GS_WORKSPACE: root }, input });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr.toString() };
}

describe("sandbox fsop path validation", () => {
  it("clean() never returns a path that leaves the workspace", async () => {
    const { clean } = (await import(/* @vite-ignore */ FSOP)) as { clean: (p: unknown) => string };
    await fc.assert(
      fc.property(fc.oneof(fc.string({ unit: "binary", maxLength: 80 }), fc.array(fc.constantFrom("..", ".", "", "a", "node_modules", "src", "\\", "\0", "b.ts"), { maxLength: 10 }).map((p) => p.join("/"))), (raw) => {
        let out: string;
        try {
          out = clean(raw);
        } catch {
          return;
        }
        const resolved = join(root, out);
        expect(resolved.startsWith(`${root}/`)).toBe(true);
        expect(out.split("/")).not.toContain("..");
        expect(["node_modules", ".vite", "dist", ".git"]).not.toContain(out.split("/")[0]);
      }),
      RUNS,
    );
  });

  it("app-side and fsop validation agree that traversal is invalid", async () => {
    const { clean } = (await import(/* @vite-ignore */ FSOP)) as { clean: (p: unknown) => string };
    await fc.assert(
      fc.property(fc.array(fc.constantFrom("..", ".", "a", "b", ""), { minLength: 1, maxLength: 6 }).map((p) => p.join("/")), (raw) => {
        const app = (() => {
          try {
            return normalizeFilePath(raw);
          } catch {
            return null;
          }
        })();
        if (app !== null) expect(clean(app)).toBe(app);
        if (raw.split("/").includes("..")) expect(app).toBeNull();
      }),
      RUNS,
    );
  });

  it("refuses to write or read through symlinks, and writes plain files", () => {
    mkdirSync(join(root, "src"), { recursive: true });
    symlinkSync(outside, join(root, "src", "escape"));
    symlinkSync(join(outside, "target.txt"), join(root, "src", "link.txt"));
    writeFileSync(join(outside, "target.txt"), "secret");

    expect(fsop(["write", "src/escape/pwn.txt"], Buffer.from("x")).code).toBe(2);
    expect(existsSync(join(outside, "pwn.txt"))).toBe(false);
    expect(fsop(["write", "src/link.txt"], Buffer.from("x")).code).toBe(2);
    expect(readFileSync(join(outside, "target.txt"), "utf8")).toBe("secret");
    expect(fsop(["read", "src/link.txt"]).code).toBe(2);
    expect(fsop(["read", "src/escape/target.txt"]).code).toBe(2);
    expect(fsop(["delete", "src/escape/target.txt"]).code).toBe(2);
    expect(existsSync(join(outside, "target.txt"))).toBe(true);

    const deep = "src/日本/é😀/a b/level.ts";
    expect(fsop(["write", deep], Buffer.from("ok")).code).toBe(0);
    expect(fsop(["read", deep]).stdout.toString()).toBe("ok");
    expect(lstatSync(join(root, deep)).isFile()).toBe(true);
    expect(fsop(["write", "node_modules/x.js"], Buffer.from("x")).code).toBe(2);
    expect(fsop(["write", "src/big.bin"], Buffer.alloc(2 * 1024 * 1024 + 1)).code).toBe(4);
    expect(fsop(["delete", "src"]).code).toBe(2);
    const listed = JSON.parse(execFileSync("node", [FSOP, "list"], { env: { ...process.env, GS_WORKSPACE: root } }).toString()) as { path: string }[];
    expect(listed.map((f) => f.path)).toContain(deep);
    expect(listed.some((f) => f.path.includes("escape"))).toBe(false);
  });
});
