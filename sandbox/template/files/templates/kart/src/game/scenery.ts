import type { Scene } from "three";

import { createBiome, rng, type Biome, type QualityTier } from "../kit";
import { indexAt, project, type TrackLayout } from "./layout";
import { Props, safeModel } from "./models";
import { THEME, type ScenerySet } from "./theme";

type Spot = { x: number; z: number; yaw: number };

export class Scenery {
  private sets: Props[] = [];
  biome: Biome | null = null;

  constructor(
    private readonly scene: Scene,
    private readonly layout: TrackLayout,
    private readonly wallLateral: number,
  ) {}

  private spotBeside(s: number, side: number, distance: number): Spot {
    const L = this.layout;
    const i = indexAt(L, s);
    const lat = side * (this.wallLateral + distance);
    return { x: L.px[i]! + L.nx[i]! * lat, z: L.pz[i]! + L.nz[i]! * lat, yaw: Math.atan2(-L.nx[i]! * side, -L.nz[i]! * side) };
  }

  private clear(x: number, z: number, margin: number) {
    const hit = project(this.layout, x, z);
    return Math.abs(hit.lateral) > this.wallLateral + margin && Math.hypot(hit.x - x, hit.z - z) > this.wallLateral + margin - 0.5;
  }

  private async scatter(set: ScenerySet, seed: number) {
    const rand = rng(seed);
    const perModel = Math.ceil(set.count / set.models.length);
    for (const id of set.models) {
      const model = await safeModel(id, { height: set.height });
      const props = new Props(this.scene, model, perModel, { tint: set.tint });
      this.sets.push(props);
      let placed = 0;
      for (let tries = 0; tries < perModel * 6 && placed < perModel; tries++) {
        const s = rand() * this.layout.length;
        const side = rand() < 0.5 ? -1 : 1;
        const d = set.minDistance + rand() * (set.maxDistance - set.minDistance);
        const spot = this.spotBeside(s, side, d);
        if (!this.clear(spot.x, spot.z, set.minDistance * 0.6)) continue;
        props.place(props.take(), spot.x, 0, spot.z, rand() * Math.PI * 2, 0.75 + rand() * 0.5);
        placed++;
      }
      props.commit();
    }
  }

  private async row(id: string, scale: number, spots: Spot[], yawOffset = 0) {
    if (!spots.length) return;
    const model = await safeModel(id, { fit: scale });
    const props = new Props(this.scene, model, spots.length);
    this.sets.push(props);
    for (const spot of spots) props.place(props.take(), spot.x, 0, spot.z, spot.yaw + yawOffset, 1);
    props.commit();
  }

  update(dt: number) {
    this.biome?.update(dt);
  }

  private buildBiome(quality: QualityTier) {
    const b = THEME.biome;
    if (b.kind === "none") return;
    const L = this.layout;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < L.count; i++) {
      minX = Math.min(minX, L.px[i]!);
      maxX = Math.max(maxX, L.px[i]!);
      minZ = Math.min(minZ, L.pz[i]!);
      maxZ = Math.max(maxZ, L.pz[i]!);
    }
    const band = 70;
    this.biome = createBiome(this.scene, {
      kind: b.kind,
      density: b.density * 1.6,
      colors: b.colors,
      seed: 9,
      quality,
      scale: 1.5,
      area: { minX: minX - band, maxX: maxX + band, minZ: minZ - band, maxZ: maxZ + band },
      avoid: (x, z, r) => {
        const hit = project(L, x, z);
        const off = Math.hypot(hit.x - x, hit.z - z);
        return !this.clear(x, z, r + 2.5) || off > band;
      },
    });
  }

  async build(quality: QualityTier = "high") {
    this.buildBiome(quality);
    const s = THEME.scenery;
    const L = this.layout.length;
    const stands: Spot[] = [];
    for (let k = 0; k < 4; k++) stands.push(this.spotBeside(L - 30 + k * 16, 1, 6));
    const tents: Spot[] = [];
    for (let k = 0; k < 5; k++) tents.push(this.spotBeside(L - 40 + k * 12, -1, 7));
    const flags: Spot[] = [];
    const boards: Spot[] = [];
    for (let k = 0; k < 14; k++) flags.push(this.spotBeside((L * k) / 14 + 8, k % 2 ? 1 : -1, 1.2));
    let maxCurve = 0;
    for (const c of this.layout.curvature) maxCurve = Math.max(maxCurve, Math.abs(c));
    for (let i = 0; i < this.layout.count; i += 40) {
      const c = this.layout.curvature[i]!;
      if (Math.abs(c) > maxCurve * 0.45) boards.push(this.spotBeside(this.layout.s[i]!, -Math.sign(c) || 1, 3.5));
    }
    const ids = (list: string[]) => list.map((id, n) => ({ id, n }));
    await Promise.all([
      this.scatter(s.trees, 11),
      this.scatter(s.bushes, 23),
      this.scatter(s.rocks, 37),
      this.row(s.stands, s.standScale, stands),
      ...ids(s.tents).map(({ id, n }) => this.row(id, s.tentScale, tents.filter((_, k) => k % s.tents.length === n))),
      ...ids(s.flags).map(({ id, n }) => this.row(id, s.flagScale, flags.filter((_, k) => k % s.flags.length === n))),
      ...ids(s.billboards).map(({ id, n }) => this.row(id, s.billboardScale, boards.filter((_, k) => k % s.billboards.length === n))),
      this.gantry(),
    ]);
  }

  private async gantry() {
    const L = this.layout;
    const model = await safeModel(THEME.scenery.gantry, { fit: THEME.scenery.gantryScale });
    const props = new Props(this.scene, model, 1);
    this.sets.push(props);
    props.place(props.take(), L.px[0]!, 0, L.pz[0]!, Math.atan2(-L.nz[0]!, L.nx[0]!), 1);
    props.commit();
  }
}
