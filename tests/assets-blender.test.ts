import { existsSync, readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { BlenderJobError, blenderProcess, BlenderUnavailableError, DEFAULT_BLENDER_OPTIONS, encodeOptions } from "@/lib/server/assets/blender-client";

import { fakeBlender, glbBytes } from "./support/assets";

describe("blender client", () => {
  it("is unavailable without a configured worker", async () => {
    await expect(blenderProcess(glbBytes(), "glb", DEFAULT_BLENDER_OPTIONS)).rejects.toBeInstanceOf(BlenderUnavailableError);
  });

  it("sends the model with token, format and options, and waits out a busy worker", async () => {
    const blender = fakeBlender({ busyTimes: 2 });
    const result = await blenderProcess(glbBytes(5000), "fbx", { ...DEFAULT_BLENDER_OPTIONS, triangleBudget: 3000 }, blender.deps);
    expect(blender.requests).toHaveLength(3);
    expect(blender.requests[2]).toMatchObject({ format: "fbx", bytes: 5000, options: { triangleBudget: 3000, targetHeight: 1 } });
    expect(result.report.outputTriangles).toBe(12_000);
    expect(result.lods.map((l) => l.ratio)).toEqual([0.5, 0.2]);
    expect(result.thumbnail?.byteLength).toBeGreaterThan(100);
  });

  it("gives up on a worker that stays busy, and passes on job errors", async () => {
    const busy = fakeBlender({ busyTimes: 100 });
    await expect(blenderProcess(glbBytes(), "glb", DEFAULT_BLENDER_OPTIONS, { ...busy.deps, busyWaitMs: 0 })).rejects.toThrow(/busy/);
    const failing = fakeBlender({ fail: "The file has no meshes." });
    await expect(blenderProcess(glbBytes(), "glb", DEFAULT_BLENDER_OPTIONS, failing.deps)).rejects.toEqual(new BlenderJobError("The file has no meshes."));
  });

  it("encodes options as base64url JSON (header-safe)", () => {
    const header = encodeOptions(DEFAULT_BLENDER_OPTIONS);
    expect(header).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(JSON.parse(Buffer.from(header, "base64url").toString())).toEqual(DEFAULT_BLENDER_OPTIONS);
  });
});

/**
 * One real run against the Blender worker container (builders/blender), when
 * it's running: BLENDER_IT_URL, BLENDER_IT_TOKEN and BLENDER_IT_SAMPLE (a GLB,
 * e.g. Khronos SciFiHelmet, CC0) must be set. Skipped otherwise.
 */
const it_ = process.env.BLENDER_IT_URL && process.env.BLENDER_IT_TOKEN && process.env.BLENDER_IT_SAMPLE && existsSync(process.env.BLENDER_IT_SAMPLE) ? it : it.skip;

describe("blender worker container", () => {
  it_(
    "cleans, decimates to the budget, makes LODs and shrinks the file",
    async () => {
      const input = new Uint8Array(readFileSync(process.env.BLENDER_IT_SAMPLE!));
      const result = await blenderProcess(input, "glb", { ...DEFAULT_BLENDER_OPTIONS, triangleBudget: 8000 }, {
        url: process.env.BLENDER_IT_URL,
        token: process.env.BLENDER_IT_TOKEN,
      });
      const r = result.report;
      console.log("[blender it]", JSON.stringify({ inputBytes: r.inputBytes, outputBytes: r.outputBytes, inputTriangles: r.inputTriangles, outputTriangles: r.outputTriangles, lods: result.lods.map((l) => [l.triangles, l.bytes]), seconds: r.seconds }));
      expect(r.outputTriangles).toBeLessThanOrEqual(8000 * 1.05);
      expect(r.outputTriangles).toBeGreaterThan(8000 * 0.8);
      expect(result.glb.byteLength).toBeLessThan(input.byteLength / 10);
      expect(result.glb.byteLength).toBeLessThan(2 * 1024 * 1024);
      expect(new TextDecoder().decode(result.glb.subarray(0, 4))).toBe("glTF");
      expect(Math.abs(r.dimensions[1] - 1)).toBeLessThan(0.01);
      expect(result.lods[0]!.triangles).toBeLessThan(r.outputTriangles);
      expect(result.thumbnail).not.toBeNull();
    },
    300_000,
  );
});
