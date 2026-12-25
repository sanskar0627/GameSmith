import { existsSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const load = (path: string): Promise<any> => import(/* @vite-ignore */ resolve(path));
const T = "sandbox/template/files/node_modules/three/build/three.module.js";
const templateInstalled = existsSync("sandbox/template/files/node_modules/three");

describe.skipIf(!templateInstalled)("kit object overrides", () => {
  it("reapplies saved inspector changes to objects named in code, by kit name or plain three name", async () => {
    const THREE = await load(T);
    const { named, objectKey, trackOverrides } = await load("sandbox/template/files/src/kit/objects.ts");
    const scene = new THREE.Scene();
    const box = () => new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0xffffff }));
    const crate = named(box(), "crate");
    const tree = box();
    tree.name = "tree";
    const other = box();
    other.name = "rock";
    scene.add(crate, tree, other);
    expect(objectKey(tree)).toBe("tree");
    const stop = trackOverrides(scene, { crate: { scale: 2 }, tree: { color: "#ff0000", hidden: false }, rock: { hidden: true } });
    stop();
    expect(crate.scale.x).toBeCloseTo(2);
    expect(`#${tree.material.color.getHexString()}`).toBe("#ff0000");
    expect(other.visible).toBe(false);
  });
});
