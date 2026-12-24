import { Color, NormalBlending, Vector3, type MeshBasicMaterial, type Scene } from "three";

import { Bursts, Trail } from "../kit";
import type { Kart } from "./kart";
import { THEME } from "./theme";

const P = THEME.particles;

export class Fx {
  private drift: Bursts[];
  private dust: Bursts;
  private boost: Bursts;
  private sparks: Bursts;
  private confetti: Bursts;
  private skids: Trail[];
  private tmp = new Vector3();
  private side = new Vector3();
  private emitAccum = 0;
  private wasDrifting = false;

  constructor(scene: Scene) {
    this.drift = P.drift.map((c) => new Bursts(scene, new Color(c), 260));
    this.dust = new Bursts(scene, new Color(P.dust), 260);
    this.boost = new Bursts(scene, new Color(P.boost), 300);
    this.sparks = new Bursts(scene, new Color(P.spark), 160);
    this.confetti = new Bursts(scene, new Color(P.confetti), 400);
    this.skids = [0, 1].map(() => {
      const trail = new Trail(scene, "#1b1b1f", 90, 0.32, { flat: true });
      const material = trail.mesh.material as MeshBasicMaterial;
      material.blending = NormalBlending;
      material.opacity = 0.55;
      return trail;
    });
    for (const b of [...this.drift, this.dust, this.boost, this.sparks, this.confetti]) b.update(0);
  }

  private rear(kart: Kart, sideways: number, out: Vector3) {
    this.side.set(Math.cos(kart.heading), 0, -Math.sin(kart.heading));
    return out.copy(kart.position).addScaledVector(kart.forward, -0.8).addScaledVector(this.side, sideways);
  }

  kart(kart: Kart, dt: number, showSkids: boolean) {
    this.emitAccum += dt * 60;
    const emit = this.emitAccum >= 1;
    if (kart.drifting && kart.driftLevel > 0 && emit) {
      const burst = this.drift[kart.driftLevel - 1]!;
      burst.emit(this.rear(kart, 0.55, this.tmp).setY(0.25), 2, 3);
      burst.emit(this.rear(kart, -0.55, this.tmp).setY(0.25), 2, 3);
    }
    if (kart.offroad && Math.abs(kart.speed) > 6 && emit) this.dust.emit(this.rear(kart, 0, this.tmp).setY(0.3), 2, 2.5);
    if (kart.boost > 0 && emit) this.boost.emit(this.rear(kart, 0, this.tmp).setY(0.55), 3, 2.2);
    if (showSkids) {
      if (kart.drifting && !this.wasDrifting) this.clearSkids();
      this.wasDrifting = kart.drifting;
      if (kart.drifting) {
        this.skids[0]!.push(this.rear(kart, 0.5, this.tmp).setY(0.05));
        this.skids[1]!.push(this.rear(kart, -0.5, this.tmp).setY(0.05));
      }
    }
  }

  wall(at: Vector3) {
    this.sparks.emit(this.tmp.copy(at).setY(0.6), 24, 6);
  }

  miniTurbo(kart: Kart, level: number) {
    const burst = this.drift[level - 1]!;
    burst.emit(this.rear(kart, 0, this.tmp).setY(0.5), 26, 5);
  }

  pad(kart: Kart) {
    this.boost.emit(this.tmp.copy(kart.position).setY(0.4), 30, 5);
  }

  celebrate(at: Vector3) {
    for (let i = 0; i < 4; i++) this.confetti.emit(this.tmp.copy(at).add(new Vector3((Math.random() - 0.5) * 6, 3 + Math.random() * 2, (Math.random() - 0.5) * 6)), 40, 7);
  }

  clearSkids() {
    for (const s of this.skids) s.clear();
  }

  update(dt: number) {
    if (this.emitAccum >= 1) this.emitAccum = 0;
    for (const b of [...this.drift, this.dust, this.boost, this.sparks, this.confetti]) b.update(dt);
  }
}
