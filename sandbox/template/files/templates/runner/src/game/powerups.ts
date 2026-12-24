import {
  AdditiveBlending,
  BoxGeometry,
  CanvasTexture,
  CylinderGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  RingGeometry,
  Scene,
  SphereGeometry,
  SRGBColorSpace,
  TorusGeometry,
  Vector3,
} from "three";

import { named } from "../kit";
import { CONFIG, LANE_X, type PowerupKind } from "./config";
import { THEME } from "./theme";

/**
 * Power-up pickups floating over the track, and their icons. Built from
 * primitives so each reads instantly: a horseshoe magnet, a twin-tank
 * jetpack, a "2x" star badge.
 */

type Pickup = { kind: PowerupKind; root: Object3D; z: number; x: number };

function metal(color: string, emissive = 0.25) {
  return new MeshStandardMaterial({ color, roughness: 0.3, metalness: 0.45, emissive: color, emissiveIntensity: emissive });
}

export function powerupIcon(kind: PowerupKind): Group {
  const g = new Group();
  const color = THEME.powerups[kind].color;
  if (kind === "magnet") {
    const arc = new Mesh(new TorusGeometry(0.42, 0.15, 10, 24, Math.PI), metal(color));
    arc.rotation.z = Math.PI;
    const tips = [-1, 1].map((s) => {
      const tip = new Mesh(new CylinderGeometry(0.15, 0.15, 0.24, 12), metal("#e8edf2", 0.1));
      tip.position.set(s * 0.42, 0.12, 0);
      return tip;
    });
    g.add(arc, ...tips);
    g.position.y = 0.1;
  } else if (kind === "jetpack") {
    const tankMat = metal(color);
    for (const s of [-1, 1]) {
      const tank = new Mesh(new CylinderGeometry(0.17, 0.17, 0.7, 14), tankMat);
      tank.position.x = s * 0.2;
      const cap = new Mesh(new SphereGeometry(0.17, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), tankMat);
      cap.position.set(s * 0.2, 0.35, 0);
      const nozzle = new Mesh(new CylinderGeometry(0.1, 0.14, 0.14, 10), metal("#3a3f4a", 0));
      nozzle.position.set(s * 0.2, -0.42, 0);
      g.add(tank, cap, nozzle);
    }
    const strap = new Mesh(new BoxGeometry(0.62, 0.12, 0.2), metal("#2b2f38", 0));
    g.add(strap);
  } else {
    const badge = new Mesh(new CylinderGeometry(0.46, 0.46, 0.14, 6), metal(color, 0.35));
    badge.rotation.x = Math.PI / 2;
    const text = document.createElement("canvas");
    text.width = text.height = 128;
    const c = text.getContext("2d")!;
    c.font = `900 72px ${THEME.ui.font}`;
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.lineWidth = 10;
    c.strokeStyle = "#1a0b2e";
    c.strokeText("2x", 64, 68);
    c.fillStyle = "#ffffff";
    c.fillText("2x", 64, 68);
    const tex = new CanvasTexture(text);
    tex.colorSpace = SRGBColorSpace;
    const label = new Mesh(new PlaneGeometry(0.7, 0.7), new MeshBasicMaterial({ map: tex, transparent: true }));
    label.position.z = 0.08;
    const back = label.clone();
    back.rotation.y = Math.PI;
    back.position.z = -0.08;
    g.add(label, back);
    g.add(badge);
  }
  return g;
}

export class Powerups {
  private pickups: Pickup[] = [];
  private lastAt = Infinity;
  private t = 0;
  private halo = new RingGeometry(0.62, 0.8, 32);
  onPickup: ((kind: PowerupKind, at: Vector3) => void) | null = null;

  constructor(private scene: Scene) {}

  reset() {
    for (const p of this.pickups) this.scene.remove(p.root);
    this.pickups.length = 0;
    this.lastAt = Infinity;
  }

  /** Maybe places a power-up in a free lane of a new row. */
  maybeSpawn(z: number, freeLanes: number[], distance: number, rand: () => number) {
    const c = CONFIG.powerups;
    if (!freeLanes.length || distance < c.from || this.lastAt - z < c.minGap || rand() > c.chance) return;
    const kinds = Object.keys(c.durations) as PowerupKind[];
    const kind = kinds[Math.floor(rand() * kinds.length)]!;
    const lane = freeLanes[Math.floor(rand() * freeLanes.length)]!;
    const root = named(new Group(), `powerup-${kind}`);
    const icon = powerupIcon(kind);
    root.add(icon);
    const glow = new Mesh(
      this.halo,
      new MeshBasicMaterial({ color: THEME.powerups[kind].color, transparent: true, opacity: 0.55, blending: AdditiveBlending, depthWrite: false }),
    );
    root.add(glow);
    const x = LANE_X[lane]!;
    root.position.set(x, 1.15, z - 4);
    this.scene.add(root);
    this.pickups.push({ kind, root, z: z - 4, x });
    this.lastAt = z;
  }

  update(dt: number, player: Vector3, playerHeight: number) {
    this.t += dt;
    for (let i = this.pickups.length - 1; i >= 0; i--) {
      const p = this.pickups[i]!;
      p.root.children[0]!.rotation.y = this.t * 2.4;
      p.root.position.y = 1.15 + Math.sin(this.t * 3 + p.z) * 0.15;
      const halo = p.root.children[1]!;
      halo.lookAt(player.x, player.y + 4, player.z + 10);
      halo.scale.setScalar(1 + Math.sin(this.t * 6) * 0.08);
      const hit = Math.abs(p.x - player.x) < 1 && Math.abs(p.z - player.z) < 1.1 && player.y < p.root.position.y + 0.8 && player.y + playerHeight > p.root.position.y - 0.6;
      if (hit) {
        this.onPickup?.(p.kind, p.root.position.clone());
        this.scene.remove(p.root);
        this.pickups.splice(i, 1);
      } else if (p.z > player.z + 12) {
        this.scene.remove(p.root);
        this.pickups.splice(i, 1);
      }
    }
  }
}
