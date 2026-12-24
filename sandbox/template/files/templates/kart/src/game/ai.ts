import { CONFIG } from "./config";
import type { Controls, Kart } from "./kart";
import { indexAt, rubberBand, type TrackLayout } from "./layout";

export class Driver {
  readonly controls: Controls = { steer: 0, throttle: 1, brake: 0, drift: false };
  private wobble = 0;
  private wobbleTime = 0;
  private driftHold = 0;

  constructor(
    readonly kart: Kart,
    readonly skill: number,
    readonly laneOffset: number,
  ) {}

  update(dt: number, layout: TrackLayout, half: number, leaderGap: number, racing: boolean) {
    const kart = this.kart;
    const a = CONFIG.ai;
    const c = this.controls;
    kart.speedFactor = this.skill * (racing ? rubberBand(leaderGap, a.rubberBand) : 1);
    if (!racing) {
      c.throttle = 0;
      c.brake = 1;
      c.steer = 0;
      c.drift = false;
      return;
    }
    if (this.wobbleTime <= 0 && Math.random() < a.mistakeChance * (1.2 - this.skill)) {
      this.wobbleTime = 0.6 + Math.random() * 0.6;
      this.wobble = (Math.random() - 0.5) * 0.9;
    }
    this.wobbleTime -= dt;
    const look = a.lookAhead + Math.abs(kart.speed) * a.lookAheadPerSpeed;
    const i = indexAt(layout, kart.s + look);
    const lateral = Math.max(-half * 0.8, Math.min(half * 0.8, layout.line[i]! + this.laneOffset * half));
    const tx = layout.px[i]! + layout.nx[i]! * lateral;
    const tz = layout.pz[i]! + layout.nz[i]! * lateral;
    const desired = Math.atan2(tx - kart.position.x, tz - kart.position.z);
    const diff = Math.atan2(Math.sin(desired - kart.heading), Math.cos(desired - kart.heading));
    c.steer = Math.max(-1, Math.min(1, -diff * a.steerGain + (this.wobbleTime > 0 ? this.wobble : 0)));

    let maxCurve = 0;
    const span = Math.ceil((look * 2.2) / (layout.length / layout.count));
    const base = indexAt(layout, kart.s);
    for (let k = 0; k < span; k += 3) maxCurve = Math.max(maxCurve, Math.abs(layout.curvature[(base + k) % layout.count]!));
    const cornerSpeed = Math.sqrt(a.cornerGrip / Math.max(1e-3, maxCurve));
    const target = Math.min(CONFIG.kart.maxSpeed * kart.speedFactor, cornerSpeed * (0.85 + this.skill * 0.2));
    c.throttle = kart.speed < target ? 1 : 0;
    c.brake = kart.speed > target + 3 ? 0.6 : 0;
    const tight = maxCurve > 0.03 && kart.speed > CONFIG.drift.minSpeed + 2;
    if (tight && Math.abs(c.steer) > 0.45) this.driftHold = 0.9 + this.skill * 0.6;
    this.driftHold -= dt;
    c.drift = this.driftHold > 0;
    if (kart.drifting && Math.sign(c.steer) !== kart.driftDir && Math.abs(c.steer) > 0.6) this.driftHold = 0;
  }
}
