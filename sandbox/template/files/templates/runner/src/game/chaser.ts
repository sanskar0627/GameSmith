import { Box3, Group, MeshBasicMaterial, PerspectiveCamera, Scene, Vector3 } from "three";

import { ease, named, type Model } from "../kit";
import { Animator } from "./animator";
import { CONFIG } from "./config";
import { tintModel } from "./models";
import { blobShadow } from "./player";
import { THEME } from "./theme";

const box = new Box3();
const corner = new Vector3();

export class Chaser {
  readonly root = named(new Group(), "chaser");
  private body = new Group();
  private animator: Animator | null = null;
  private shadow = blobShadow(1.2);
  private gap: number = CONFIG.chaser.startGap;
  private target: number = CONFIG.chaser.startGap;
  private fit = 1;
  private entrance = 1;
  private side = 1;
  alert = 0;
  screen = 0;
  private caught = false;

  constructor(
    scene: Scene,
    private camera: PerspectiveCamera,
  ) {
    this.root.add(this.body);
    scene.add(this.root, this.shadow);
  }

  setModel(model: Model) {
    tintModel(model.scene, THEME.chaser.tint);
    model.scene.rotation.y = Math.PI;
    const wide = Math.max(model.size.x, model.size.z);
    const c = CONFIG.chaser;
    this.fit = Math.min(1, c.maxWidth / Math.max(0.01, wide), c.maxHeightRatio * CONFIG.player.height / Math.max(0.01, model.size.y));
    this.body.scale.setScalar(this.fit);
    this.body.add(model.scene);
    this.animator = new Animator(model.scene, model);
    this.animator.play("run", { fade: 0 });
  }

  get close() {
    return this.alert > 0;
  }

  start(px = 0) {
    this.caught = false;
    this.gap = CONFIG.chaser.startGap;
    this.alert = CONFIG.chaser.introTime;
    this.entrance = -CONFIG.chaser.entranceDelay / CONFIG.chaser.entranceTime;
    this.side = px <= 0 ? 1 : -1;
    this.root.position.x = px + this.side * CONFIG.chaser.entranceFrom;
    this.animator?.play("run", { fade: 0.1 });
  }

  hide() {
    this.root.visible = false;
    this.shadow.visible = false;
    this.screen = 0;
  }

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

  private measure(): number {
    box.setFromObject(this.body);
    if (box.isEmpty()) return 0;
    let top = -Infinity;
    let bottom = Infinity;
    for (let i = 0; i < 8; i++) {
      corner.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).project(this.camera);
      if (corner.z > 1) return 0;
      top = Math.max(top, corner.y);
      bottom = Math.min(bottom, corner.y);
    }
    return Math.max(0, Math.min(1, (Math.min(1, top) - Math.max(-1, bottom)) / 2));
  }

  update(dt: number, px: number, py: number, pz: number, speed: number, ground: number) {
    const c = CONFIG.chaser;
    if (this.alert > 0 && !this.caught) this.alert -= dt;
    if (this.entrance < 1) this.entrance = Math.min(1, this.entrance + dt / c.entranceTime);
    const shown = Math.max(0, this.entrance);
    this.target = this.caught ? c.caughtGap : this.alert > 0 ? c.alertGap : c.awayGap;
    this.gap += (this.target - this.gap) * Math.min(1, dt * (this.target > this.gap ? 0.8 : 2.5));
    const r = this.root.position;
    if (!this.caught && this.entrance >= 1) this.side = px <= 0 ? 1 : -1;
    const lateral = this.caught ? 0 : this.side * (c.sideOffset + (1 - ease.outCubic(shown)) * (c.entranceFrom - c.sideOffset));
    r.x += (px + lateral - r.x) * Math.min(1, dt * (this.entrance < 1 ? 12 : 5));
    r.y += (Math.max(ground, py * 0.6) - r.y) * Math.min(1, dt * 6);
    r.z = pz + this.gap;
    const pop = this.entrance < 1 ? Math.max(0.001, ease.outBack(shown)) : 1;
    this.body.scale.setScalar(this.fit * pop);
    this.root.visible = this.gap < CONFIG.camera.offset.z - 0.4 && this.entrance > 0;
    if (this.root.visible) {
      this.root.updateMatrixWorld(true);
      this.screen = this.measure();
      if (this.screen > c.maxScreen && !this.caught) {
        const squeeze = c.maxScreen / this.screen;
        this.body.scale.setScalar(this.fit * pop * Math.max(0.55, squeeze));
        this.root.updateMatrixWorld(true);
        this.screen = this.measure();
      }
    } else {
      this.screen = 0;
    }
    this.shadow.visible = this.root.visible;
    this.shadow.position.set(r.x, ground + 0.03, r.z);
    this.shadow.scale.setScalar(this.body.scale.x / Math.max(0.01, this.fit));
    (this.shadow.material as MeshBasicMaterial).opacity = 0.8 * Math.min(1, shown * 1.5);
    this.animator?.setSpeed(this.caught ? 1 : speed / CONFIG.speed.start);
    this.animator?.update(dt);
  }
}
