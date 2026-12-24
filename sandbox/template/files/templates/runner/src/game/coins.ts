import { MeshStandardMaterial, Scene, Vector3 } from "three";

import { CONFIG, LANE_X } from "./config";
import { Props, safeModel, tintModel } from "./models";
import type { Obstacles, Row } from "./obstacles";
import { THEME } from "./theme";

/**
 * Coins: one InstancedMesh for all of them (a single draw call), laid out in
 * lines, arcs over barriers and along train roofs. The magnet pulls them in.
 */

type Coin = { slot: number; x: number; y: number; z: number; pulled: boolean };

export class Coins {
  private props!: Props;
  private coins: Coin[] = [];
  private spin = 0;
  private scale = 1;
  /** Called with the world position of each collected coin. */
  onCollect: ((at: Vector3) => void) | null = null;
  private readonly at = new Vector3();

  constructor(private scene: Scene) {}

  async build() {
    const model = await safeModel(THEME.coin.model, { fit: THEME.coin.size });
    tintModel(model.scene, undefined, { color: THEME.coin.emissive, intensity: THEME.coin.emissiveIntensity });
    model.scene.traverse((o) => {
      const mat = (o as { material?: MeshStandardMaterial }).material;
      if (mat && "metalness" in mat) {
        mat.metalness = 0.6;
        mat.roughness = 0.25;
      }
    });
    // Centered on its middle so it spins in place.
    model.scene.children[0]!.position.y -= model.size.y / 2;
    this.props = new Props(this.scene, model, CONFIG.coins.pool, { dynamic: true, name: "coin" });
  }

  reset() {
    for (const c of this.coins) this.props.release(c.slot);
    this.coins.length = 0;
  }

  get count() {
    return this.coins.length;
  }

  add(x: number, y: number, z: number) {
    const slot = this.props.take();
    if (slot < 0) return;
    this.coins.push({ slot, x, y, z, pulled: false });
  }

  /** A straight line of coins down one lane. */
  line(lane: number, fromZ: number, count: number, y = CONFIG.coins.hoverHeight) {
    for (let i = 0; i < count; i++) this.add(LANE_X[lane]!, y, fromZ - i * CONFIG.coins.spacing);
  }

  /** Lays coins for a new obstacle row (one lane per row, picked to reward good lines). */
  layRow(row: Row, obstacles: Obstacles, rand: () => number) {
    if (rand() > CONFIG.coins.chance) return;
    const [minN, maxN] = CONFIG.coins.runLength;
    const n = minN + Math.floor(rand() * (maxN - minN + 1));
    const options = row.lanes.map((k, lane) => ({ k, lane })).filter(({ k }) => k !== "moving");
    if (!options.length) return;
    const pick = options[Math.floor(rand() * options.length)]!;
    const ob = row.obstacles[pick.lane];
    const x = LANE_X[pick.lane]!;
    const hover = CONFIG.coins.hoverHeight;
    if (pick.k === "low" && ob) {
      // An arc over the barrier: the jump that collects them clears it.
      const span = 9;
      for (let i = 0; i < 7; i++) {
        const t = i / 6;
        this.add(x, hover + Math.sin(t * Math.PI) * 2.3, ob.front + span / 2 - t * span);
      }
    } else if (pick.k === "train" && ob) {
      // Up the ramp (if any) and along the roof.
      const start = ob.front + ob.ramp;
      const end = ob.back + 1;
      const step = CONFIG.coins.spacing * 1.2;
      for (let z = start; z > end; z -= step) this.add(x, obstacles.groundAt(x, z) + hover, z);
    } else if (pick.k === "high" && ob) {
      // Low line under the beam: rolling collects them.
      for (let i = 0; i < 5; i++) this.add(x, 0.5, ob.front + 4 - i * 2);
    } else {
      this.line(pick.lane, row.z + 6, n);
    }
  }

  update(dt: number, player: Vector3, magnet: boolean, playerZ: number) {
    this.spin += dt * 4;
    const r = CONFIG.coins.pickupRadius;
    const magnetR2 = CONFIG.powerups.magnetRadius ** 2;
    const targetY = player.y + 1;
    for (let i = this.coins.length - 1; i >= 0; i--) {
      const c = this.coins[i]!;
      if (magnet && !c.pulled) {
        const dx = c.x - player.x;
        const dz = c.z - player.z;
        if (dx * dx + dz * dz < magnetR2 && c.z < player.z + 1) c.pulled = true;
      }
      if (c.pulled) {
        // Fly to the player, faster as it gets closer.
        const k = Math.min(1, dt * 14);
        c.x += (player.x - c.x) * k;
        c.y += (targetY - c.y) * k;
        c.z += (player.z - c.z) * k;
      }
      if (Math.abs(c.x - player.x) < r && Math.abs(c.z - player.z) < r && c.y > player.y - 0.4 && c.y < player.y + 2.3) {
        this.at.set(c.x, c.y, c.z);
        this.props.release(c.slot);
        this.coins.splice(i, 1);
        this.onCollect?.(this.at);
        continue;
      }
      if (c.z > playerZ + 12) {
        this.props.release(c.slot);
        this.coins.splice(i, 1);
        continue;
      }
      const bob = Math.sin(this.spin * 0.8 + c.z * 0.5) * 0.08;
      this.props.place(c.slot, c.x, c.y + bob, c.z, this.spin + c.z * 0.3, this.scale);
    }
    this.props.commit();
  }

  /** Removes coins inside an obstacle that moved onto them (oncoming trains). */
  clearInside(x: number, front: number, back: number) {
    for (let i = this.coins.length - 1; i >= 0; i--) {
      const c = this.coins[i]!;
      if (Math.abs(c.x - x) < 1 && c.z <= front && c.z >= back && c.y < 3.5) {
        this.props.release(c.slot);
        this.coins.splice(i, 1);
      }
    }
  }
}
