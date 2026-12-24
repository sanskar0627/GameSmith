import {
  BoxGeometry,
  CanvasTexture,
  Group,
  Mesh,
  MeshStandardMaterial,
  RepeatWrapping,
  Scene,
  SRGBColorSpace,
  Vector3,
  BufferGeometry,
  Float32BufferAttribute,
} from "three";

import { rng, type Model } from "../kit";
import { CONFIG, LANE_X } from "./config";
import { Props, safeModel } from "./models";
import { THEME } from "./theme";

/**
 * Trains, barriers and ramps: spawning rows of them ahead of the player,
 * moving oncoming trains, recycling, and the collision shapes.
 *
 * Coordinates: the player runs toward -z. An obstacle spans z from `back`
 * (most negative) to `front` (the face the player meets first).
 */

export type Kind = "free" | "train" | "moving" | "low" | "high";

export type Obstacle = {
  kind: Exclude<Kind, "free">;
  lane: number;
  front: number;
  back: number;
  /** Top surface height (trains can be run on). */
  top: number;
  /** Ramp length in front of a train (0 = none). */
  ramp: number;
  /** Moving trains travel toward the player (m/s). */
  speed: number;
  parts: { props: Props; slot: number; offset: number }[];
  /** Already hit (so one obstacle can only hurt once). */
  spent: boolean;
};

export type Row = { z: number; lanes: Kind[]; obstacles: (Obstacle | null)[] };

const LANE_HALF = 0.95;

function stripeTexture(a: string, b: string): CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 32;
  const g = c.getContext("2d")!;
  g.fillStyle = a;
  g.fillRect(0, 0, 128, 32);
  g.fillStyle = b;
  for (let x = -32; x < 160; x += 32) {
    g.beginPath();
    g.moveTo(x, 32);
    g.lineTo(x + 16, 32);
    g.lineTo(x + 32, 0);
    g.lineTo(x + 16, 0);
    g.fill();
  }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.wrapS = t.wrapT = RepeatWrapping;
  return t;
}

/** A Model-shaped wrapper around procedural meshes, so Props can instance them. */
function procedural(build: (root: Group) => void, size: Vector3): Model {
  const root = new Group();
  build(root);
  return { scene: root, animations: [], size, clip: () => undefined };
}

export class Obstacles {
  readonly active: Obstacle[] = [];
  /** Height of a train roof (all trains share it). */
  trainTop = 3;
  rampLength = 7;
  private carLength = 4;
  private front!: Props;
  private middles: Props[] = [];
  private tail!: Props;
  private moving!: Props;
  private low!: Props;
  private lowDepth = 0.5;
  private high!: Props;
  private ramps!: Props;
  private trainScale = 1;
  private lowScale = 1;
  private nextRow = 0;
  private rand = rng(1);
  /** Called for each new row (coins and power-ups use it). */
  onRow: ((row: Row) => void) | null = null;

  constructor(private scene: Scene) {}

  async build() {
    const o = THEME.obstacles;
    const [front, tail, moving, low, ...middles] = await Promise.all([
      safeModel(o.trainFront),
      safeModel(o.trainTail),
      safeModel(o.movingFront),
      safeModel(o.low),
      ...o.trainMiddle.map((id) => safeModel(id)),
    ]);
    this.trainScale = o.trainWidth / Math.max(front!.size.x, 0.01);
    this.carLength = front!.size.z * this.trainScale;
    this.trainTop = front!.size.y * this.trainScale;
    this.rampLength = this.trainTop * 2.3;
    this.front = new Props(this.scene, front!, 14, { dynamic: true, name: "train-front" });
    this.tail = new Props(this.scene, tail!, 14, { name: "train-tail" });
    this.moving = new Props(this.scene, moving!, 6, { dynamic: true, name: "moving-train" });
    this.middles = middles.map((m) => new Props(this.scene, m, 24, { name: "train-car" }));
    // Low barrier: its long side spans the lane.
    const lowModel = low!;
    this.lowScale = o.lowHeight / Math.max(lowModel.size.y, 0.01);
    this.lowDepth = lowModel.size.x * this.lowScale;
    this.low = new Props(this.scene, lowModel, 16, { name: "low-barrier" });

    // Overhead barrier (roll under): two posts and a striped beam with a sign.
    const t = THEME.track;
    const stripes = stripeTexture(t.stripeA, t.stripeB);
    const beamMat = new MeshStandardMaterial({ map: stripes, roughness: 0.5 });
    const postMat = new MeshStandardMaterial({ color: "#5c6470", metalness: 0.6, roughness: 0.4 });
    this.high = new Props(
      this.scene,
      procedural((root) => {
        const beam = new Mesh(new BoxGeometry(2.1, 0.55, 0.22), beamMat);
        beam.position.y = 1.75;
        const lowerBeam = new Mesh(new BoxGeometry(2.1, 0.22, 0.18), beamMat);
        lowerBeam.position.y = 1.34;
        const posts = [-1, 1].map((s) => {
          const p = new Mesh(new BoxGeometry(0.14, 2.15, 0.14), postMat);
          p.position.set(s * 1.02, 1.07, 0);
          return p;
        });
        root.add(beam, lowerBeam, ...posts);
      }, new Vector3(2.2, 2.15, 0.3)),
      16,
      { name: "overhead-barrier" },
    );

    // Ramp up to the train roof: a striped wedge.
    const len = this.rampLength;
    const h = this.trainTop;
    const w = o.trainWidth * 0.95;
    const wedge = new BufferGeometry();
    // Slope (two triangles) from (z=0, y=0) up to (z=-len, y=h), plus the back wall.
    const p = [
      -w / 2, 0, 0, w / 2, 0, 0, w / 2, h, -len,
      -w / 2, 0, 0, w / 2, h, -len, -w / 2, h, -len,
      -w / 2, 0, -len, -w / 2, h, -len, w / 2, h, -len,
      -w / 2, 0, -len, w / 2, h, -len, w / 2, 0, -len,
      -w / 2, 0, 0, -w / 2, h, -len, -w / 2, 0, -len,
      w / 2, 0, 0, w / 2, 0, -len, w / 2, h, -len,
    ];
    const uv = [0, 0, 1, 0, 1, 4, 0, 0, 1, 4, 0, 4, 0, 0, 0, 1, 1, 1, 0, 0, 1, 1, 1, 0, 0, 0, 1, 1, 1, 0, 0, 0, 1, 0, 1, 1];
    wedge.setAttribute("position", new Float32BufferAttribute(p, 3));
    wedge.setAttribute("uv", new Float32BufferAttribute(uv, 2));
    wedge.computeVertexNormals();
    const rampTex = stripeTexture(t.ramp, t.stripeB);
    rampTex.repeat.set(1, 1);
    this.ramps = new Props(
      this.scene,
      procedural((root) => root.add(new Mesh(wedge, new MeshStandardMaterial({ map: rampTex, roughness: 0.7 }))), new Vector3(w, h, len)),
      12,
      { name: "ramp" },
    );
  }

  reset(playerZ: number, seed = Date.now()) {
    for (const ob of this.active) this.free(ob);
    this.active.length = 0;
    this.nextRow = playerZ - CONFIG.spawn.firstRowAt;
    this.rand = rng(seed >>> 0);
  }

  /** Spawns rows ahead, moves oncoming trains, removes what is behind. */
  update(dt: number, playerZ: number, distance: number, speedFactor: number) {
    while (this.nextRow > playerZ - CONFIG.spawn.ahead) {
      this.spawnRow(this.nextRow, distance + (playerZ - this.nextRow), speedFactor);
      const gap = CONFIG.spawn.gapStart + (CONFIG.spawn.gapEnd - CONFIG.spawn.gapStart) * speedFactor;
      this.nextRow -= gap * (0.85 + this.rand() * 0.4);
    }
    for (let i = this.active.length - 1; i >= 0; i--) {
      const ob = this.active[i]!;
      if (ob.speed > 0) {
        const dz = ob.speed * dt;
        ob.front += dz;
        ob.back += dz;
        this.place(ob);
      }
      if (ob.back > playerZ + CONFIG.spawn.behind) {
        this.free(ob);
        this.active.splice(i, 1);
      }
    }
    for (const p of [this.front, this.tail, this.moving, this.low, this.high, this.ramps, ...this.middles]) p.commit();
  }

  /** Height of the walkable surface under (x, z): ground 0, ramps and train roofs. */
  groundAt(x: number, z: number): number {
    let y = 0;
    for (const ob of this.active) {
      if (ob.kind !== "train" && ob.kind !== "moving") continue;
      if (Math.abs(x - LANE_X[ob.lane]!) > LANE_HALF) continue;
      if (z <= ob.front && z >= ob.back) y = Math.max(y, ob.top);
      else if (ob.ramp > 0 && z > ob.front && z <= ob.front + ob.ramp) y = Math.max(y, ob.top * (1 - (z - ob.front) / ob.ramp));
    }
    return y;
  }

  /**
   * What the player's box touches. `fromFront` tells a head-on hit (crash)
   * from a sideways one (stumble).
   */
  hitTest(x: number, y: number, z: number, height: number, prevZ: number, halfWidth = 0.35, halfDepth = 0.4): { ob: Obstacle; fromFront: boolean } | null {
    for (const ob of this.active) {
      if (ob.spent) continue;
      const lx = LANE_X[ob.lane]!;
      if (Math.abs(x - lx) > LANE_HALF + halfWidth) continue;
      if (z - halfDepth > ob.front || z + halfDepth < ob.back) continue;
      let bottom = 0;
      let top = ob.top;
      if (ob.kind === "high") {
        bottom = 1.22;
        top = 2.4;
      }
      // Standing on it (train roofs) or clear above/below.
      if (y >= top - 0.35 || y + height <= bottom) continue;
      const fromFront = prevZ - halfDepth >= ob.front - 0.05 || ob.speed > 0;
      return { ob, fromFront: fromFront && Math.abs(x - lx) < LANE_HALF };
    }
    return null;
  }

  private spawnRow(z: number, distance: number, speedFactor: number) {
    const s = CONFIG.spawn;
    const busy = 1 + (s.busyAtMax - 1) * speedFactor;
    const lanes: Kind[] = LANE_X.map(() => {
      const r = this.rand();
      let acc = 0;
      if (r < (acc += s.trainChance * busy)) return "train";
      if (distance > s.movingTrainFrom && r < (acc += s.movingTrainChance * busy)) return "moving";
      if (r < (acc += s.lowChance * busy)) return "low";
      if (r < (acc += s.highChance * busy)) return "high";
      return "free";
    });
    // Always leave a way through on the ground: at least one lane that is free, low or high.
    if (!lanes.some((k) => k === "free" || k === "low" || k === "high")) lanes[Math.floor(this.rand() * lanes.length)] = "free";
    // Moving trains need their lane clear all the way to the player.
    lanes.forEach((k, lane) => {
      if (k === "moving" && this.active.some((ob) => ob.lane === lane && ob.back > z - 2)) lanes[lane] = "train";
    });
    const obstacles = lanes.map((kind, lane) => (kind === "free" ? null : this.spawn(kind, lane, z)));
    this.onRow?.({ z, lanes, obstacles });
  }

  private spawn(kind: Exclude<Kind, "free">, lane: number, z: number): Obstacle {
    const ob: Obstacle = { kind, lane, front: z, back: z, top: 0, ramp: 0, speed: 0, parts: [], spent: false };
    if (kind === "train" || kind === "moving") {
      const [minCars, maxCars] = CONFIG.spawn.cars;
      const cars = kind === "moving" ? 2 + Math.floor(this.rand() * 2) : minCars + Math.floor(this.rand() * (maxCars - minCars + 1));
      const gap = 0.25;
      for (let c = 0; c < cars; c++) {
        const props = c === 0 ? (kind === "moving" ? this.moving : this.front) : c === cars - 1 ? this.tail : this.middles[c % this.middles.length]!;
        ob.parts.push({ props, slot: props.take(), offset: -(c * (this.carLength + gap) + this.carLength / 2) });
      }
      ob.back = z - cars * (this.carLength + gap);
      ob.top = this.trainTop;
      if (kind === "moving") {
        // Starts further out and comes toward the player.
        ob.speed = CONFIG.spawn.movingTrainSpeed;
      } else if (this.rand() < CONFIG.spawn.rampChance) {
        ob.ramp = this.rampLength;
        ob.parts.push({ props: this.ramps, slot: this.ramps.take(), offset: this.rampLength });
      }
    } else if (kind === "low") {
      ob.top = THEME.obstacles.lowHeight;
      ob.back = z - this.lowDepth;
      ob.parts.push({ props: this.low, slot: this.low.take(), offset: -this.lowDepth / 2 });
    } else {
      ob.top = 2.15;
      ob.back = z - 0.3;
      ob.parts.push({ props: this.high, slot: this.high.take(), offset: -0.15 });
    }
    this.place(ob);
    this.active.push(ob);
    return ob;
  }

  private place(ob: Obstacle) {
    const x = LANE_X[ob.lane]!;
    for (const part of ob.parts) {
      if (part.props === this.low) part.props.place(part.slot, x, 0, ob.front + part.offset, Math.PI / 2, this.lowScale);
      else if (part.props === this.high || part.props === this.ramps) part.props.place(part.slot, x, 0, ob.front + part.offset, 0, 1);
      else part.props.place(part.slot, x, 0, ob.front + part.offset, 0, this.trainScale);
    }
  }

  private free(ob: Obstacle) {
    for (const part of ob.parts) part.props.release(part.slot);
    ob.parts.length = 0;
  }
}
