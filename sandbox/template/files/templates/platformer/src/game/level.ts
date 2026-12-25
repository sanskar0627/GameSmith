import {
  AdditiveBlending,
  BoxGeometry,
  BufferAttribute,
  Color,
  CylinderGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  Vector3,
  type BufferGeometry,
  type Scene,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

import { createBiome, groundMaterial, makeNoiseTexture, named, rng, type Biome, type Physics, type PhysicsBody, type QualityTier } from "../kit";
import { CONFIG } from "./config";
import type { Level, Mover, Platform, V3 } from "./levels";
import { Props, safeModel, tintModel } from "./models";
import { THEME, type LevelLook } from "./theme";

export type MoverState = { def: Mover; mesh: Mesh; body: PhysicsBody; position: Vector3; delta: Vector3; half: Vector3 };
export type Pickup = { position: Vector3; taken: boolean; slot: number };
export type Star = { position: Vector3; taken: boolean; object: Object3D; index: number };
export type Checkpoint = { position: Vector3; active: boolean; object: Object3D };
export type Spring = { position: Vector3; object: Object3D; squash: number };

const WATER_Y = -5.5;

function platformDepth(p: Platform): number {
  if (p.depth) return p.depth;
  if (p.kind === "float") return CONFIG.world.platformDepth;
  if (p.kind === "stone") return 1.4;
  return p.at[1] - WATER_Y + 1;
}

function coloredBox(w: number, h: number, d: number, color: Color, cx: number, cy: number, cz: number): BufferGeometry {
  const g = new BoxGeometry(w, h, d);
  const uv = g.getAttribute("uv") as BufferAttribute;
  const normal = g.getAttribute("normal") as BufferAttribute;
  for (let i = 0; i < uv.count; i++) {
    const nx = Math.abs(normal.getX(i));
    const ny = Math.abs(normal.getY(i));
    const sx = ny > 0.5 ? w : nx > 0.5 ? d : w;
    const sy = ny > 0.5 ? d : h;
    uv.setXY(i, uv.getX(i) * sx * 0.25, uv.getY(i) * sy * 0.25);
  }
  const colors = new Float32Array(uv.count * 3);
  for (let i = 0; i < uv.count; i++) {
    const shade = normal.getY(i) < -0.5 ? 0.55 : 1;
    colors[i * 3] = color.r * shade;
    colors[i * 3 + 1] = color.g * shade;
    colors[i * 3 + 2] = color.b * shade;
  }
  g.setAttribute("color", new BufferAttribute(colors, 3));
  g.translate(cx, cy, cz);
  return g;
}

export class LevelWorld {
  readonly root = new Group();
  readonly bodies: PhysicsBody[] = [];
  movers: MoverState[] = [];
  coins: Pickup[] = [];
  stars: Star[] = [];
  checkpoints: Checkpoint[] = [];
  springs: Spring[] = [];
  hazards: Vector3[] = [];
  goal = new Vector3();
  goalObject: Object3D | null = null;
  private coinProps: Props | null = null;
  private beacon: Mesh | null = null;
  private time = 0;
  private extras: Object3D[] = [];
  biome: Biome | null = null;

  constructor(
    private readonly scene: Scene,
    private readonly physics: Physics,
    readonly level: Level,
    readonly look: LevelLook,
    private readonly quality: QualityTier = "high",
  ) {
    scene.add(this.root);
  }

  async build() {
    const L = this.level;
    const look = this.look;
    const caps: BufferGeometry[] = [];
    const sides: BufferGeometry[] = [];
    const top = new Color(look.top);
    const side = new Color(look.side);
    const stone = new Color(look.stone);
    const stoneSide = new Color(look.stoneSide);
    for (const p of L.platforms) {
      const [x, y, z] = p.at;
      const [w, d] = p.size;
      const depth = platformDepth(p);
      const isStone = p.kind === "stone";
      const cap = 0.35;
      caps.push(coloredBox(w + 0.16, cap, d + 0.16, isStone ? stone : top, x, y - cap / 2 + 0.02, z));
      sides.push(coloredBox(w, depth, d, isStone ? stoneSide : side, x, y - depth / 2, z));
      this.bodies.push(this.physics.add(null, { type: "fixed", shape: { box: [w / 2, depth / 2, d / 2] }, position: { x, y: y - depth / 2, z }, friction: 0.2 }));
    }
    const noise = makeNoiseTexture("#ffffff", 0.18, 1, 7);
    const capMesh = named(new Mesh(mergeGeometries(caps, false)!, new MeshStandardMaterial({ vertexColors: true, map: noise, roughness: 0.9 })), "platform-tops");
    const sideNoise = makeNoiseTexture("#ffffff", 0.28, 1, 9);
    const sideMaterial = new MeshStandardMaterial({ vertexColors: true, map: sideNoise, roughness: 1 });
    sideMaterial.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * ${CONFIG.world.sideFill.toFixed(2)};`);
    };
    sideMaterial.customProgramCacheKey = () => "pf-side-fill";
    const sideMesh = named(new Mesh(mergeGeometries(sides, false)!, sideMaterial), "platform-sides");
    capMesh.receiveShadow = sideMesh.receiveShadow = true;
    capMesh.castShadow = sideMesh.castShadow = true;
    this.root.add(capMesh, sideMesh);

    const waterMaterial = groundMaterial({ pattern: look.waterPattern, color: look.water, detail: look.waterDetail, glow: look.waterGlowColor, glowIntensity: look.waterGlow }, 900 / 20, 13);
    if (look.waterGlow > 0 && !waterMaterial.emissiveMap) {
      waterMaterial.emissive.set(look.waterGlowColor);
      waterMaterial.emissiveIntensity = look.waterGlow * 0.6;
    }
    const water = named(new Mesh(new PlaneGeometry(900, 900), waterMaterial), "water");
    water.rotation.x = -Math.PI / 2;
    water.position.set(L.goal[0] / 2, WATER_Y, 0);
    this.root.add(water);

    const moverMat = new MeshStandardMaterial({ color: THEME.mover.top, roughness: 0.6 });
    const moverSideMat = new MeshStandardMaterial({ color: THEME.mover.side, roughness: 0.8 });
    for (const def of L.movers) {
      const [w, d] = def.size;
      const h = 0.5;
      const mesh = named(new Mesh(new BoxGeometry(w, h, d), [moverSideMat, moverSideMat, moverMat, moverSideMat, moverSideMat, moverSideMat]), "moving-platform");
      mesh.castShadow = mesh.receiveShadow = true;
      const start = new Vector3(...def.from);
      mesh.position.set(start.x, start.y - h / 2, start.z);
      this.scene.add(mesh);
      this.extras.push(mesh);
      const body = this.physics.add(mesh, { type: "kinematic", shape: { box: [w / 2, h / 2, d / 2] }, friction: 0.2 });
      this.movers.push({ def, mesh, body, position: start.clone(), delta: new Vector3(), half: new Vector3(w / 2, h / 2, d / 2) });
    }

    this.buildBiome();
    await Promise.all([this.buildPickups(), this.buildProps(), this.decorate(), this.backdrop()]);
  }

  private async buildPickups() {
    const p = THEME.pickups;
    const L = this.level;
    const coin = await safeModel(p.coin, { fit: p.coinSize });
    tintModel(coin.scene, undefined, { color: "#ffb300", intensity: 0.35 });
    this.coinProps = new Props(this.root, coin, Math.max(1, L.coins.length), { dynamic: true });
    this.coins = L.coins.map((c) => {
      const slot = this.coinProps!.take();
      return { position: new Vector3(...c), taken: false, slot };
    });
    const star = await safeModel(p.star, { fit: p.starSize });
    tintModel(star.scene, undefined, { color: THEME.ui.star, intensity: 0.6 });
    this.stars = L.stars.map((s, index) => {
      const object = star.scene.clone();
      object.position.set(...s);
      this.root.add(object);
      return { position: new Vector3(...s), taken: false, object, index };
    });
  }

  private async buildProps() {
    const p = THEME.pickups;
    const L = this.level;
    const [flag, spring, spikes, chest] = await Promise.all([
      safeModel(p.checkpoint, { height: p.checkpointHeight }),
      safeModel(p.spring, { height: p.springHeight }),
      safeModel(p.hazard, { fit: p.hazardSize }),
      safeModel(p.goal, { height: p.goalHeight }),
    ]);
    this.checkpoints = L.checkpoints.map((c) => {
      const object = flag.scene.clone();
      object.position.set(...c);
      object.scale.setScalar(0.8);
      this.root.add(object);
      return { position: new Vector3(...c), active: false, object };
    });
    this.springs = L.springs.map((s) => {
      const object = spring.scene.clone();
      object.position.set(...s);
      this.root.add(object);
      return { position: new Vector3(...s), object, squash: 0 };
    });
    if (L.hazards.length) {
      const props = new Props(this.root, spikes, L.hazards.length);
      for (const h of L.hazards) props.place(props.take(), h[0], h[1], h[2], 0, 1);
      props.commit();
    }
    this.hazards = L.hazards.map((h) => new Vector3(...h));
    this.goal.set(...L.goal);
    const goal = chest.scene;
    goal.position.copy(this.goal);
    goal.rotation.y = -Math.PI / 2;
    this.root.add(goal);
    this.goalObject = goal;
    const beacon = new Mesh(
      new CylinderGeometry(0.9, 1.4, 22, 20, 1, true),
      new MeshBasicMaterial({ color: THEME.ui.star, transparent: true, opacity: 0.22, blending: AdditiveBlending, depthWrite: false, fog: false }),
    );
    beacon.position.copy(this.goal).add(new Vector3(0, 11, 0));
    this.root.add(beacon);
    this.beacon = beacon;
  }

  private async decorate() {
    const look = this.look;
    const rand = rng(this.level.id.length * 97 + this.level.platforms.length);
    const spots: Map<string, V3[]> = new Map(look.decor.map((id) => [id, []]));
    const busy = [...this.level.coins, ...this.level.checkpoints, ...this.level.springs, ...this.level.hazards, this.level.goal, this.level.start];
    for (const p of this.level.platforms) {
      const [w, d] = p.size;
      if (w * d < 14 || p.kind === "float") continue;
      const count = Math.min(6, Math.floor((w * d) / 10));
      for (let k = 0; k < count; k++) {
        const edge = rand() < 0.7;
        const x = p.at[0] + (rand() - 0.5) * (w - 1.2) * (edge ? 1 : 0.6);
        const z = p.at[2] + (edge ? (rand() < 0.5 ? -1 : 1) * (d / 2 - 0.7) : (rand() - 0.5) * (d - 1.2));
        const id = look.decor[Math.floor(rand() * look.decor.length)]!;
        const room = /tree/.test(id) ? 3.6 : 1.6;
        if (busy.some((b) => Math.hypot(b[0] - x, b[2] - z) < room)) continue;
        spots.get(id)!.push([x, p.at[1], z]);
      }
    }
    await Promise.all(
      [...spots.entries()].filter(([, list]) => list.length).map(async ([id, list]) => {
        const tall = /tree/.test(id);
        const model = await safeModel(id, tall ? { height: 3.2 } : { fit: 1.1 });
        const props = new Props(this.root, model, list.length, { tint: look.decorTint });
        for (const [x, y, z] of list) props.place(props.take(), x, y, z, rand() * Math.PI * 2, 0.8 + rand() * 0.45);
        props.commit();
      }),
    );
  }

  private buildBiome() {
    const b = THEME.biome;
    if (b.kind === "none") return;
    const L = this.level;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const p of L.platforms) {
      minX = Math.min(minX, p.at[0] - p.size[0] / 2);
      maxX = Math.max(maxX, p.at[0] + p.size[0] / 2);
      minZ = Math.min(minZ, p.at[2] - p.size[1] / 2);
      maxZ = Math.max(maxZ, p.at[2] + p.size[1] / 2);
    }
    const margin = 26;
    this.biome = createBiome(this.root, {
      kind: b.kind,
      density: b.density * 2.2,
      colors: b.colors,
      seed: L.id.length * 17 + 3,
      quality: this.quality,
      scale: 1.3,
      pools: false,
      area: { minX: minX - margin, maxX: maxX + margin, minZ: minZ - margin, maxZ: maxZ + margin },
      ground: () => WATER_Y,
      avoid: (x, z, r) =>
        L.platforms.some((p) => Math.abs(x - p.at[0]) < p.size[0] / 2 + r + 0.6 && Math.abs(z - p.at[2]) < p.size[1] / 2 + r + 0.6) ||
        L.movers.some((m) => Math.hypot(x - (m.from[0] + m.to[0]) / 2, z - (m.from[2] + m.to[2]) / 2) < r + 2 + Math.hypot(m.to[0] - m.from[0], m.to[2] - m.from[2]) / 2),
    });
  }

  private async backdrop() {
    const look = this.look;
    if (!look.backdrop.length) return;
    const L = this.level;
    const rand = rng(L.id.length * 31 + 5);
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const p of L.platforms) {
      minX = Math.min(minX, p.at[0] - p.size[0] / 2);
      maxX = Math.max(maxX, p.at[0] + p.size[0] / 2);
      minZ = Math.min(minZ, p.at[2] - p.size[1] / 2);
      maxZ = Math.max(maxZ, p.at[2] + p.size[1] / 2);
    }
    const spots: Map<string, V3[]> = new Map(look.backdrop.map((id) => [id, []]));
    const clearance = 18 + look.backdropHeight * 0.55;
    const far = (x: number, z: number) =>
      L.platforms.every((p) => {
        const dx = Math.max(0, Math.abs(x - p.at[0]) - p.size[0] / 2);
        const dz = Math.max(0, Math.abs(z - p.at[2]) - p.size[1] / 2);
        return Math.hypot(dx, dz) >= clearance;
      });
    const width = maxX - minX + clearance * 2 + 40;
    const depth = maxZ - minZ + clearance * 2 + 40;
    let placed = 0;
    for (let tries = 0; tries < 400 && placed < 36; tries++) {
      const t = rand();
      const edge = rand();
      let x: number;
      let z: number;
      if (edge < 0.7) {
        x = minX - clearance - 20 + t * width;
        z = rand() < 0.75 ? minZ - clearance - rand() * 30 : maxZ + clearance + rand() * 30;
      } else {
        z = minZ - clearance - 20 + t * depth;
        x = rand() < 0.5 ? minX - clearance - rand() * 30 : maxX + clearance + rand() * 30;
      }
      if (!far(x, z)) continue;
      const id = look.backdrop[Math.floor(rand() * look.backdrop.length)]!;
      spots.get(id)!.push([x, WATER_Y, z]);
      placed++;
    }
    await Promise.all(
      [...spots.entries()].filter(([, list]) => list.length).map(async ([id, list]) => {
        const model = await safeModel(id, { height: look.backdropHeight });
        const props = new Props(this.root, model, list.length, { tint: look.backdropTint });
        for (const [x, y, z] of list) props.place(props.take(), x, y, z, rand() * Math.PI * 2, 0.7 + rand() * 0.6);
        props.commit();
      }),
    );
  }

  moverPosition(m: Mover, t: number, out: Vector3) {
    const k = 0.5 - 0.5 * Math.cos(((t / m.period + (m.phase ?? 0)) % 1) * Math.PI * 2);
    return out.set(m.from[0] + (m.to[0] - m.from[0]) * k, m.from[1] + (m.to[1] - m.from[1]) * k, m.from[2] + (m.to[2] - m.from[2]) * k);
  }

  update(dt: number) {
    this.time += dt;
    this.biome?.update(dt);
    const next = new Vector3();
    for (const m of this.movers) {
      this.moverPosition(m.def, this.time, next);
      m.delta.subVectors(next, m.position);
      m.position.copy(next);
      m.body.moveTo({ x: next.x, y: next.y - m.half.y, z: next.z });
    }
    if (this.coinProps) {
      const spin = this.time * 3;
      for (const c of this.coins) {
        if (c.taken) continue;
        this.coinProps.place(c.slot, c.position.x, c.position.y + Math.sin(this.time * 2 + c.position.x) * 0.08, c.position.z, spin, 1);
      }
      this.coinProps.commit();
    }
    for (const s of this.stars) {
      if (s.taken) continue;
      s.object.rotation.y = this.time * 1.6;
      s.object.position.y = s.position.y + Math.sin(this.time * 2.2 + s.index) * 0.18;
    }
    for (const sp of this.springs) {
      sp.squash = Math.max(0, sp.squash - dt * 4);
      sp.object.scale.set(1 + sp.squash * 0.3, 1 - sp.squash * 0.5 + Math.sin(sp.squash * 12) * sp.squash * 0.3, 1 + sp.squash * 0.3);
    }
    if (this.beacon) (this.beacon.material as MeshBasicMaterial).opacity = 0.16 + Math.sin(this.time * 2) * 0.06;
  }

  takeCoin(c: Pickup) {
    c.taken = true;
    this.coinProps?.release(c.slot);
  }

  takeStar(s: Star) {
    s.taken = true;
    s.object.visible = false;
  }

  activate(cp: Checkpoint) {
    cp.active = true;
    tintModel(cp.object, "#ffffff", { color: THEME.particles.checkpoint, intensity: 0.8 });
  }

  dispose() {
    for (const b of this.bodies) this.physics.remove(b);
    for (const m of this.movers) {
      this.physics.remove(m.body);
      this.scene.remove(m.mesh);
    }
    for (const e of this.extras) this.scene.remove(e);
    this.scene.remove(this.root);
  }
}
