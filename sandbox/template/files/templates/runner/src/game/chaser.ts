import { Group, MeshBasicMaterial, Scene } from "three";

import { named, type Model } from "../kit";
import { Animator } from "./animator";
import { CONFIG } from "./config";
import { tintModel } from "./models";
import { blobShadow } from "./player";
import { THEME } from "./theme";

/**
 * The chaser: runs close behind at the start of every run, drops back,
 * closes in again after a stumble, and catches the player on a second one.
 */
export class Chaser {
  readonly root = named(new Group(), "chaser");
  private animator: Animator | null = null;
  private shadow = blobShadow(1.4);
  /** Meters behind the player. */
  private gap = 2.6;
  private target = 2.6;
  /** Seconds the chaser stays close (after a stumble or at the start). */
  alert = 0;
  private caught = false;

  constructor(scene: Scene) {
    scene.add(this.root, this.shadow);
  }

  setModel(model: Model) {
    tintModel(model.scene, THEME.chaser.tint);
    model.scene.rotation.y = Math.PI;
    this.root.add(model.scene);
    this.animator = new Animator(model.scene, model);
    this.animator.play("run", { fade: 0 });
  }

  get close() {
    return this.alert > 0;
  }

  /** Start of a run: right behind, then falls back. */
  start() {
    this.caught = false;
    this.gap = 2.1;
    this.alert = 2.2;
    this.animator?.play("run", { fade: 0.1 });
  }

  /** After a stumble. Returns true if this one is a catch (already close). */
  stumble(): boolean {
    const wasClose = this.alert > 0;
    this.alert = CONFIG.stumble.chaserTime;
    return wasClose;
  }

  catchPlayer() {
    this.caught = true;
    this.alert = 999;
    if (!this.animator?.play("cheer", { fade: 0.15, once: false })) this.animator?.play("idle", { fade: 0.15 });
  }

  update(dt: number, px: number, py: number, pz: number, speed: number, ground: number) {
    if (this.alert > 0 && !this.caught) this.alert -= dt;
    this.target = this.caught ? 1.6 : this.alert > 0 ? 2.4 : 18;
    this.gap += (this.target - this.gap) * Math.min(1, dt * (this.target > this.gap ? 0.8 : 2.5));
    const r = this.root.position;
    // A little to the side so it never blocks the view of the runner.
    const side = this.caught ? 0 : px <= 0 ? 0.9 : -0.9;
    r.x += (px + side - r.x) * Math.min(1, dt * 5);
    r.y += (Math.max(ground, py * 0.6) - r.y) * Math.min(1, dt * 6);
    r.z = pz + this.gap;
    this.root.visible = this.gap < 12;
    this.shadow.visible = this.root.visible;
    this.shadow.position.set(r.x, ground + 0.03, r.z);
    (this.shadow.material as MeshBasicMaterial).opacity = 0.8;
    this.animator?.setSpeed(this.caught ? 1 : speed / CONFIG.speed.start);
    this.animator?.update(dt);
  }
}
