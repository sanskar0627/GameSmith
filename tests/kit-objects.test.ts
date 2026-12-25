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

describe.skipIf(!templateInstalled)("kit selection", () => {
  it("selects the named kart around its model however deep the model sits, but not a whole level", async () => {
    const THREE = await load(T);
    const { named, selectable } = await load("sandbox/template/files/src/kit/objects.ts");
    const scene = new THREE.Scene();
    const mesh = () => new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
    const asset = (id: string) => {
      const root = named(new THREE.Group(), id);
      root.userData.gsAsset = id;
      const part = mesh();
      root.add(part);
      return { root, part };
    };

    const kart = named(new THREE.Group(), "kart");
    const body = new THREE.Group();
    const holder = new THREE.Group();
    const car = asset("kart-oobi");
    const shadow = mesh();
    holder.add(car.root);
    body.add(holder);
    kart.add(body, shadow);
    scene.add(kart);
    expect(selectable(car.part)).toBe(kart);
    expect(selectable(shadow)).toBe(kart);

    const level = named(new THREE.Group(), "level");
    const row = new THREE.Group();
    const inner = new THREE.Group();
    const tree = asset("tree");
    inner.add(tree.root);
    row.add(inner);
    level.add(row, named(mesh(), "flag"));
    scene.add(level);
    expect(selectable(tree.part)).toBe(tree.root);

    const enemy = named(new THREE.Group(), "enemy");
    const bot = asset("bot");
    enemy.add(bot.root, named(mesh(), "health"));
    scene.add(enemy);
    expect(selectable(bot.part)).toBe(enemy);
  });
});
