import { Color, Vector3, type Scene } from "three";

import { Bursts } from "../kit";
import { THEME } from "./theme";

const P = THEME.particles;

export class Fx {
  private dust: Bursts;
  private coin: Bursts;
  private star: Bursts;
  private poof: Bursts;
  private hit: Bursts;
  private checkpoint: Bursts;
  private tmp = new Vector3();
  private stepTimer = 0;

  constructor(scene: Scene) {
    this.dust = new Bursts(scene, new Color(P.dust), 220);
    this.coin = new Bursts(scene, new Color(P.coin), 260);
    this.star = new Bursts(scene, new Color(P.star), 260);
    this.poof = new Bursts(scene, new Color(P.poof), 200);
    this.hit = new Bursts(scene, new Color(P.hit), 120);
    this.checkpoint = new Bursts(scene, new Color(P.checkpoint), 200);
    for (const b of this.all()) b.update(0);
  }

  private all() {
    return [this.dust, this.coin, this.star, this.poof, this.hit, this.checkpoint];
  }

  run(at: Vector3, speed: number, dt: number) {
    this.stepTimer -= dt * speed;
    if (this.stepTimer > 0) return;
    this.stepTimer = 1.6;
    this.dust.emit(this.tmp.copy(at).setY(at.y + 0.1), 2, 1.2);
  }

  land(at: Vector3, strength: number) {
    this.dust.emit(this.tmp.copy(at).setY(at.y + 0.1), Math.min(26, 6 + strength * 1.2), 2.6);
  }

  jump(at: Vector3) {
    this.dust.emit(this.tmp.copy(at).setY(at.y + 0.1), 8, 1.8);
  }

  pickup(at: Vector3) {
    this.coin.emit(at, 10, 3.4);
  }

  starBurst(at: Vector3) {
    this.star.emit(at, 60, 7);
  }

  stomp(at: Vector3) {
    this.poof.emit(this.tmp.copy(at).setY(at.y + 0.4), 30, 4.5);
  }

  hurt(at: Vector3) {
    this.hit.emit(this.tmp.copy(at).setY(at.y + 1), 24, 5);
  }

  activate(at: Vector3) {
    this.checkpoint.emit(this.tmp.copy(at).setY(at.y + 1.6), 50, 5.5);
  }

  celebrate(at: Vector3) {
    for (let i = 0; i < 5; i++) this.star.emit(this.tmp.copy(at).add(new Vector3((Math.random() - 0.5) * 4, 2 + Math.random() * 2, (Math.random() - 0.5) * 4)), 30, 6);
  }

  update(dt: number) {
    for (const b of this.all()) b.update(dt);
  }
}
