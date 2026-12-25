import { Group, Object3D, Vector3, type Scene } from "three";

import { named, SquashStretch, type Model } from "../kit";
import { CONFIG } from "./config";
import { project, type TrackHit, type TrackLayout } from "./layout";
import type { Racer } from "./theme";
import { blobShadow } from "./shadow";
import { THEME } from "./theme";

export type Controls = { steer: number; throttle: number; brake: number; drift: boolean };

export type KartEvents = {
  wall?(kart: Kart, impact: number): void;
  driftLevel?(kart: Kart, level: number): void;
  miniTurbo?(kart: Kart, level: number): void;
  pad?(kart: Kart): void;
  lap?(kart: Kart): void;
};

const tmp = new Vector3();

export class Kart {
  readonly root = named(new Group(), "kart");
  readonly body = new Group();
  readonly squash = new SquashStretch(this.body, { stiffness: 260, damping: 12, limit: 0.3 });
  readonly position = new Vector3();
  readonly forward = new Vector3(0, 0, 1);
  heading = 0;
  speed = 0;
  slip = 0;
  steer = 0;
  drifting = false;
  driftDir = 0;
  driftCharge = 0;
  driftLevel = 0;
  boost = 0;
  offroad = false;
  laps = 0;
  s = 0;
  lateral = 0;
  halfway = false;
  finishedAt: number | null = null;
  lapTimes: number[] = [];
  lapStart = 0;
  wrongWay = 0;
  speedFactor = 1;
  readonly hit: TrackHit = { index: -1, s: 0, lateral: 0, x: 0, z: 0, tx: 0, tz: 1 };
  private padCooldown = 0;
  private bounce = 0;
  private visualYaw = 0;
  private wheelSpin = 0;
  events: KartEvents = {};

  constructor(
    scene: Scene,
    readonly racer: Racer,
    readonly isPlayer: boolean,
  ) {
    const shadow = blobShadow(1.9, 2.4);
    shadow.position.y = 0.07;
    this.root.add(this.body, shadow);
    scene.add(this.root);
  }

  setModel(model: Model) {
    while (this.body.children.length) this.body.remove(this.body.children[0]!);
    const holder = new Object3D();
    holder.rotation.y = THEME.modelYaw;
    holder.add(model.scene);
    this.body.add(holder);
  }

  get name() {
    return this.racer.name;
  }

  place(x: number, z: number, heading: number, layout: TrackLayout) {
    this.position.set(x, 0, z);
    this.heading = heading;
    this.speed = 0;
    this.slip = 0;
    this.boost = 0;
    this.drifting = false;
    this.driftCharge = 0;
    this.driftLevel = 0;
    this.laps = 0;
    this.halfway = false;
    this.finishedAt = null;
    this.lapTimes = [];
    this.lapStart = 0;
    this.wrongWay = 0;
    this.hit.index = -1;
    project(layout, x, z, -1, this.hit);
    this.s = this.hit.s;
    if (this.s > layout.length * 0.5) this.laps = -1;
    this.sync(0);
  }

  update(dt: number, c: Controls, layout: TrackLayout, half: number, wallLateral: number, pads: { s: number; lateral: number }[]) {
    const k = CONFIG.kart;
    const d = CONFIG.drift;
    const b = CONFIG.boost;
    this.steer += (c.steer - this.steer) * Math.min(1, dt * 10);
    this.squash.stretch = this.boost > 0 ? -0.05 : 0;
    this.squash.update(dt);

    const wantsDrift = c.drift && Math.abs(this.speed) > d.minSpeed && !this.offroad;
    if (wantsDrift && !this.drifting && Math.abs(c.steer) > 0.2) {
      this.drifting = true;
      this.driftDir = Math.sign(c.steer);
      this.driftCharge = 0;
      this.driftLevel = 0;
      this.bounce = 0.18;
      this.squash.squash(0.1);
    } else if (this.drifting && (!wantsDrift || Math.abs(this.speed) < d.minSpeed * 0.7)) {
      this.endDrift();
    }

    const top = (this.offroad ? k.offroadMaxSpeed : k.maxSpeed) * this.speedFactor + (this.boost > 0 ? b.extraSpeed : 0);
    if (this.boost > 0) {
      this.boost -= dt;
      this.speed = Math.min(top, this.speed + b.accel * dt);
    } else if (c.throttle > 0) {
      const room = Math.max(0, 1 - this.speed / Math.max(1, top));
      this.speed += k.accel * c.throttle * (0.35 + room * 0.65) * dt;
    }
    if (c.brake > 0) {
      if (this.speed > 0.5) this.speed -= k.brake * c.brake * dt;
      else this.speed = Math.max(-k.reverseSpeed, this.speed - k.accel * 0.6 * c.brake * dt);
    }
    if (c.throttle <= 0 && c.brake <= 0 && this.boost <= 0) this.speed -= Math.sign(this.speed) * Math.min(Math.abs(this.speed), k.coastDrag * dt);
    if (this.speed > top) this.speed = Math.max(top, this.speed - (this.offroad ? k.offroadDrag : 10) * dt);

    const speedRatio = Math.min(1, Math.abs(this.speed) / k.maxSpeed);
    let yawRate: number;
    if (this.drifting) {
      const steerIn = this.steer * this.driftDir;
      yawRate = this.driftDir * (d.baseRate + Math.max(-0.6, steerIn) * d.steerRange) * (0.6 + speedRatio * 0.6);
      this.driftCharge += dt * (0.7 + Math.max(0, steerIn) * 0.6);
      const level = this.driftCharge > d.charge[2] ? 3 : this.driftCharge > d.charge[1] ? 2 : this.driftCharge > d.charge[0] ? 1 : 0;
      if (level !== this.driftLevel) {
        this.driftLevel = level;
        if (level > 0) this.events.driftLevel?.(this, level);
      }
    } else {
      const low = Math.min(1, Math.abs(this.speed) / 6);
      yawRate = this.steer * k.steerRate * low * (1 - speedRatio * (1 - k.steerAtSpeed)) * Math.sign(this.speed || 1);
    }
    this.heading -= yawRate * dt;
    const targetSlip = this.drifting ? -this.driftDir * d.slipAngle : -this.steer * speedRatio * 0.08;
    this.slip += (targetSlip - this.slip) * Math.min(1, dt * (this.drifting ? d.grip : k.grip));
    const moveYaw = this.heading + this.slip * 0.55;
    this.forward.set(Math.sin(this.heading), 0, Math.cos(this.heading));
    this.position.x += Math.sin(moveYaw) * this.speed * dt;
    this.position.z += Math.cos(moveYaw) * this.speed * dt;

    const prevS = this.s;
    project(layout, this.position.x, this.position.z, this.hit.index, this.hit);
    this.s = this.hit.s;
    this.lateral = this.hit.lateral;
    this.offroad = Math.abs(this.lateral) > half + CONFIG.track.curb * 0.6;
    const limit = wallLateral - k.radius * 0.8;
    if (Math.abs(this.lateral) > limit) {
      const side = Math.sign(this.lateral);
      const nx = layout.nx[this.hit.index]!;
      const nz = layout.nz[this.hit.index]!;
      const over = Math.abs(this.lateral) - limit;
      this.position.x -= nx * side * over;
      this.position.z -= nz * side * over;
      const into = (Math.sin(moveYaw) * nx + Math.cos(moveYaw) * nz) * side;
      if (into > 0) {
        const impact = into * Math.abs(this.speed);
        this.speed *= 1 - into * (1 - k.wallSpeedKeep);
        const tangentYaw = Math.atan2(layout.tx[this.hit.index]!, layout.tz[this.hit.index]!);
        const facing = Math.cos(this.heading - tangentYaw) >= 0 ? tangentYaw : tangentYaw + Math.PI;
        this.heading += Math.atan2(Math.sin(facing - this.heading), Math.cos(facing - this.heading)) * k.wallBounce;
        if (impact > 4) {
          this.bounce = Math.min(0.4, impact * 0.02);
          this.squash.squash(Math.min(0.3, impact * 0.015));
          this.events.wall?.(this, impact);
          if (this.drifting) this.endDrift(false);
        }
      }
    }

    const L = layout.length;
    if (prevS > L * 0.75 && this.s < L * 0.25) {
      if (this.laps < 0 || this.halfway) {
        this.laps++;
        this.halfway = false;
        if (this.laps > 0) this.completeLap();
      }
    } else if (prevS < L * 0.25 && this.s > L * 0.75) {
      this.laps--;
    }
    if (this.s > L * 0.45 && this.s < L * 0.55) this.halfway = true;

    const along = Math.sin(this.heading) * this.hit.tx + Math.cos(this.heading) * this.hit.tz;
    this.wrongWay = along < -0.3 && Math.abs(this.speed) > 3 ? this.wrongWay + dt : 0;

    this.padCooldown -= dt;
    if (this.padCooldown <= 0) {
      for (const pad of pads) {
        const ds = this.s - pad.s;
        if (ds >= 0 && ds < CONFIG.track.padLength && Math.abs(this.lateral - pad.lateral) < 2.4) {
          this.boost = Math.max(this.boost, b.padSeconds);
          this.speed = Math.max(this.speed, k.maxSpeed);
          this.padCooldown = 0.8;
          this.events.pad?.(this);
          break;
        }
      }
    }
    this.sync(dt);
  }

  completeLap() {
    this.events.lap?.(this);
  }

  endDrift(reward = true) {
    if (reward && this.driftLevel > 0) {
      this.boost = Math.max(this.boost, CONFIG.drift.boost[this.driftLevel - 1]!);
      this.squash.pop(0.12 + this.driftLevel * 0.05);
      this.events.miniTurbo?.(this, this.driftLevel);
    }
    this.drifting = false;
    this.driftCharge = 0;
    this.driftLevel = 0;
    this.driftDir = 0;
  }

  startBoost(seconds: number) {
    this.boost = Math.max(this.boost, seconds);
  }

  push(other: Kart) {
    tmp.subVectors(this.position, other.position);
    tmp.y = 0;
    const dist = tmp.length();
    const min = CONFIG.kart.radius * 2;
    if (dist >= min || dist < 1e-4) return false;
    tmp.multiplyScalar((min - dist) / dist / 2);
    this.position.add(tmp);
    other.position.sub(tmp);
    const avg = (this.speed + other.speed) / 2;
    this.speed = this.speed * 0.8 + avg * 0.2;
    other.speed = other.speed * 0.8 + avg * 0.2;
    this.bounce = Math.max(this.bounce, 0.12);
    return true;
  }

  sync(dt: number) {
    this.root.position.copy(this.position);
    this.root.rotation.y = this.heading;
    this.visualYaw += (this.slip * 1.25 - this.visualYaw) * Math.min(1, dt * 12);
    this.body.rotation.y = this.visualYaw;
    const speedRatio = Math.min(1, Math.abs(this.speed) / CONFIG.kart.maxSpeed);
    this.body.rotation.z = -this.steer * speedRatio * 0.07 + (this.drifting ? this.driftDir * 0.06 : 0);
    this.bounce = Math.max(0, this.bounce - dt * 0.9);
    this.wheelSpin += this.speed * dt;
    const hop = this.bounce > 0 ? Math.abs(Math.sin(this.bounce * 26)) * this.bounce * 0.9 : 0;
    const rumble = this.offroad ? Math.sin(this.wheelSpin * 9) * 0.035 : 0;
    this.body.position.y = hop + rumble;
    this.body.rotation.x = this.boost > 0 ? -0.05 : this.speed < 0 ? 0.02 : 0;
  }

  distance(length: number) {
    return this.laps * length + this.s;
  }
}
