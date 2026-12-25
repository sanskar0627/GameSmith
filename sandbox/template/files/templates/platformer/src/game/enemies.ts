import { Group, Vector3, type Scene } from "three";

import { AnimationController, cloneModel, named, procedural, type Model } from "../kit";
import { CONFIG } from "./config";
import type { Patrol } from "./levels";
import { tintModel } from "./models";
import { blobShadow } from "./shadow";
import { THEME } from "./theme";

export type Enemy = {
  root: Group;
  position: Vector3;
  from: Vector3;
  to: Vector3;
  speed: number;
  t: number;
  dir: number;
  alive: boolean;
  squash: number;
  anim: AnimationController | null;
  wobble: number;
};

export class Enemies {
  list: Enemy[] = [];
  private template: Model | null = null;

  constructor(private readonly scene: Scene) {}

  setModel(model: Model) {
    this.template = model;
    tintModel(model.scene, THEME.enemy.tint);
  }

  spawn(patrols: Patrol[]) {
    this.clear();
    for (const [i, p] of patrols.entries()) {
      const root = named(new Group(), "enemy");
      const from = new Vector3(...p.from);
      const to = new Vector3(...p.to);
      let anim: AnimationController | null = null;
      if (this.template) {
        const body = cloneModel(this.template.scene);
        body.traverse((o) => (o.castShadow = true));
        root.add(body);
        anim = new AnimationController(body, this.template.animations, { states: { walk: THEME.enemy.walk, die: { clip: THEME.enemy.die, loop: false } }, initial: "walk" });
      }
      const shadow = blobShadow(1.2);
      shadow.position.y = 0.04;
      root.add(shadow);
      root.position.copy(from);
      this.scene.add(root);
      this.list.push({ root, position: from.clone(), from, to, speed: p.speed ?? CONFIG.enemy.speed, t: (i * 0.37) % 1, dir: 1, alive: true, squash: 0, anim, wobble: i });
    }
  }

  clear() {
    for (const e of this.list) this.scene.remove(e.root);
    this.list = [];
  }

  stomp(e: Enemy) {
    e.alive = false;
    e.squash = 1;
    e.anim?.oneShot("die", { speed: 1.6 });
  }

  update(dt: number, time: number) {
    for (const e of this.list) {
      if (!e.alive) {
        e.squash = Math.max(0, e.squash - dt * 1.6);
        e.root.scale.set(1 + (1 - e.squash) * 0.6, Math.max(0.05, e.squash * 0.35), 1 + (1 - e.squash) * 0.6);
        if (e.squash <= 0) e.root.visible = false;
        e.anim?.update(dt);
        continue;
      }
      const length = Math.max(0.1, e.from.distanceTo(e.to));
      e.t += (e.dir * e.speed * dt) / length;
      if (e.t >= 1 || e.t <= 0) {
        e.t = Math.max(0, Math.min(1, e.t));
        e.dir *= -1;
      }
      e.position.lerpVectors(e.from, e.to, e.t);
      e.root.position.copy(e.position);
      const dx = (e.to.x - e.from.x) * e.dir;
      const dz = (e.to.z - e.from.z) * e.dir;
      procedural.face(e.root, dx, dz, dt, 6);
      const hop = Math.abs(Math.sin(time * 6 + e.wobble));
      e.root.scale.set(1 + (1 - hop) * 0.08, 1 - (1 - hop) * 0.1, 1 + (1 - hop) * 0.08);
      e.anim?.update(dt);
    }
  }
}
