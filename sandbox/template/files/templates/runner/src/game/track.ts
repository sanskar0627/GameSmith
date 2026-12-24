import {
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  Color,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
  RepeatWrapping,
  Scene,
  SRGBColorSpace,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

import { named, rng } from "../kit";
import { CONFIG, LANE_X } from "./config";
import { Props, safeModel } from "./models";
import { THEME } from "./theme";

/**
 * The endless track and everything beside it. The bed (gravel, rails,
 * sleepers or a road) is a fixed strip that hops forward in whole texture
 * tiles, so it never swims. Buildings, street props and the far skyline are
 * instanced and recycled from behind the camera to the horizon.
 */

const TILE = 4.8; // texture repeat and snap length (a multiple of the sleeper spacing)
const SLEEPER = 1.2;
const LENGTH = 288; // strip length, a multiple of TILE

function canvasTexture(draw: (g: CanvasRenderingContext2D, size: number) => void, size = 256): CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  draw(canvas.getContext("2d")!, size);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.anisotropy = 4;
  return texture;
}

function speckle(g: CanvasRenderingContext2D, size: number, base: string, detail: string, count: number, seed: number) {
  const rand = rng(seed);
  g.fillStyle = base;
  g.fillRect(0, 0, size, size);
  const a = new Color(base);
  const b = new Color(detail);
  for (let i = 0; i < count; i++) {
    const c = a.clone().lerp(b, rand()).offsetHSL(0, 0, (rand() - 0.5) * 0.12);
    g.fillStyle = `#${c.getHexString()}`;
    const r = 0.8 + rand() * 2.6;
    g.beginPath();
    g.arc(rand() * size, rand() * size, r, 0, Math.PI * 2);
    g.fill();
  }
}

type Placed = { props: Props; slot: number; z: number };

export class Track {
  /** Everything that snaps forward with the player. */
  private bed: Mesh[] = [];
  private sleepers: InstancedMesh | null = null;
  private placed: { left: Placed[]; right: Placed[]; props: Placed[]; skyline: Placed[] } = { left: [], right: [], props: [], skyline: [] };
  private cursor = { left: 0, right: 0, props: 0, skyline: 0 };
  private buildings: Props[] = [];
  private streetProps: Props[] = [];
  private skyline: Props[] = [];
  private rand = rng(7);

  constructor(private scene: Scene) {}

  async build() {
    const width = CONFIG.lanes * CONFIG.laneWidth + 1.4;
    const t = THEME.track;

    // Track bed.
    const bedTexture =
      t.style === "rails"
        ? canvasTexture((g, s) => speckle(g, s, t.ground, t.groundDetail, 2600, 11))
        : canvasTexture((g, s) => {
            speckle(g, s, t.ground, t.groundDetail, 900, 5);
            // Dashed lane paint between lanes.
            g.fillStyle = t.sideEdge;
            for (let i = 1; i < CONFIG.lanes; i++) {
              const x = (i / CONFIG.lanes) * s;
              g.fillRect(x - 3, 0, 6, s * 0.55);
            }
          });
    bedTexture.repeat.set(t.style === "rails" ? width / 2.4 : 1, LENGTH / TILE);
    const bed = named(new Mesh(new PlaneGeometry(width, LENGTH), new MeshStandardMaterial({ map: bedTexture, roughness: 0.95 })), "track");
    bed.rotation.x = -Math.PI / 2;
    this.addBed(bed);

    // Sidewalks with a bright curb, and the wide ground they sit on.
    const sideW = THEME.scenery.setback - (CONFIG.lanes * CONFIG.laneWidth + 1.4) / 2 + 0.6;
    const sideGeo = new BoxGeometry(sideW, 0.4, LENGTH).translate(0, 0.2, 0);
    {
      const sideTexture = canvasTexture((g, s) => {
        speckle(g, s, t.side, t.sideEdge, 500, 3);
        g.fillStyle = "rgba(0,0,0,0.18)";
        g.fillRect(0, 0, s, 3); // paving joints
      });
      sideTexture.repeat.set(1, LENGTH / 2.4);
      const sideMat = new MeshStandardMaterial({ map: sideTexture, roughness: 0.9 });
      for (const sign of [-1, 1]) {
        const side = named(new Mesh(sideGeo, sideMat), "sidewalk");
        side.position.x = sign * (width / 2 + sideW / 2);
        this.addBed(side, false);
      }
      const curbMat = new MeshStandardMaterial({ color: t.sideEdge, roughness: 0.6 });
      for (const sign of [-1, 1]) {
        const curb = named(new Mesh(new BoxGeometry(0.22, 0.46, LENGTH), curbMat), "curb");
        curb.position.set(sign * (width / 2 + 0.11), 0.23, 0);
        this.addBed(curb, false);
      }
    }
    const field = named(new Mesh(new PlaneGeometry(400, LENGTH), new MeshStandardMaterial({ color: new Color(t.side).multiplyScalar(0.78), roughness: 1 })), "ground");
    field.rotation.x = -Math.PI / 2;
    field.position.y = -0.02;
    this.addBed(field, false);

    if (t.style === "rails") {
      // Two rails per lane, merged into one mesh.
      const rails: BufferGeometry[] = [];
      for (const x of LANE_X) for (const s of [-0.62, 0.62]) rails.push(new BoxGeometry(0.11, 0.16, LENGTH).translate(x + s, 0.2, 0));
      const railGeo = mergeGeometries(rails);
      if (railGeo) this.addBed(named(new Mesh(railGeo, new MeshStandardMaterial({ color: t.rail, metalness: 0.85, roughness: 0.3 })), "rails"));
      // Sleepers: one InstancedMesh for every lane.
      const perLane = LENGTH / SLEEPER;
      const sleepers = named(
        new InstancedMesh(new BoxGeometry(1.9, 0.12, 0.32), new MeshStandardMaterial({ color: t.sleeper, roughness: 0.85 }), perLane * LANE_X.length),
        "sleepers",
      );
      const m = new Matrix4();
      let i = 0;
      for (const x of LANE_X) for (let k = 0; k < perLane; k++) sleepers.setMatrixAt(i++, m.makeTranslation(x, 0.07, -LENGTH / 2 + k * SLEEPER));
      sleepers.frustumCulled = false;
      this.sleepers = sleepers;
      this.addBed(sleepers);
    }

    // Instanced scenery.
    const s = THEME.scenery;
    const models = await Promise.all(s.buildings.map((id) => safeModel(id)));
    this.buildings = models.map((m) => new Props(this.scene, m, 12, { name: `building-${m.scene.userData.gsName ?? "block"}` }));
    const props = await Promise.all(s.props.map((id) => safeModel(id)));
    this.streetProps = props.map((m) => new Props(this.scene, m, 14));
    const sky = await Promise.all(s.skyline.map((id) => safeModel(id)));
    this.skyline = sky.map((m) => new Props(this.scene, m, 18));
  }

  private addBed(mesh: Mesh, receive = true) {
    mesh.receiveShadow = receive;
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    this.bed.push(mesh);
  }

  /** Clears scenery (new run). */
  reset(playerZ: number) {
    for (const list of Object.values(this.placed)) {
      for (const p of list) p.props.release(p.slot);
      list.length = 0;
    }
    this.cursor = { left: playerZ + 30, right: playerZ + 30, props: playerZ + 20, skyline: playerZ + 60 };
    this.rand = rng(7);
    this.update(playerZ);
  }

  update(playerZ: number) {
    // The bed hops forward in whole tiles.
    const snapped = Math.floor(playerZ / TILE) * TILE - LENGTH / 2 + 40;
    for (const mesh of this.bed) mesh.position.z = snapped;

    const ahead = playerZ - CONFIG.spawn.ahead;
    const behind = playerZ + CONFIG.spawn.behind;
    const s = THEME.scenery;
    const halfTrack = (CONFIG.lanes * CONFIG.laneWidth) / 2 + 0.7;

    // Buildings, both sides, facing the track.
    for (const side of ["left", "right"] as const) {
      const sign = side === "left" ? -1 : 1;
      while (this.cursor[side] > ahead) {
        const props = this.pickFree(this.buildings);
        if (!props) break;
        const scale = s.buildingScale * (0.92 + this.rand() * 0.2);
        const along = props.size.x * scale; // rotated: model width runs along the track
        const depth = props.size.z * scale;
        const z = this.cursor[side] - along / 2;
        const slot = props.take();
        props.place(slot, sign * (s.setback + depth / 2), 0, z, -sign * Math.PI / 2, scale);
        this.placed[side].push({ props, slot, z });
        this.cursor[side] -= along + 0.6 + this.rand() * 2.5;
      }
    }

    // Street props on the sidewalks, alternating sides.
    while (this.cursor.props > ahead && this.streetProps.length) {
      const props = this.pickFree(this.streetProps);
      if (!props) break;
      const slot = props.take();
      const sign = this.rand() < 0.5 ? -1 : 1;
      props.place(slot, sign * (halfTrack + 1.6), 0.4, this.cursor.props, sign > 0 ? Math.PI / 2 : -Math.PI / 2, s.propScale);
      this.placed.props.push({ props, slot, z: this.cursor.props });
      this.cursor.props -= 9 + this.rand() * 8;
    }

    // Far skyline.
    while (this.cursor.skyline > ahead - 60 && this.skyline.length) {
      for (const sign of [-1, 1]) {
        const props = this.pickFree(this.skyline);
        if (!props) continue;
        const slot = props.take();
        const scale = s.skylineScale * (0.8 + this.rand() * 0.6);
        props.place(slot, sign * (s.setback + 22 + this.rand() * 30), 0, this.cursor.skyline - this.rand() * 6, this.rand() * Math.PI, scale);
        this.placed.skyline.push({ props, slot, z: this.cursor.skyline });
      }
      this.cursor.skyline -= 12 + this.rand() * 10;
    }

    for (const list of Object.values(this.placed)) {
      for (let i = list.length - 1; i >= 0; i--) {
        const p = list[i]!;
        if (p.z > behind + 40) {
          p.props.release(p.slot);
          list.splice(i, 1);
        }
      }
    }
    for (const group of [this.buildings, this.streetProps, this.skyline]) for (const p of group) p.commit();
  }

  private pickFree(list: Props[]): Props | null {
    for (let tries = 0; tries < 6; tries++) {
      const props = list[Math.floor(this.rand() * list.length)];
      if (props && props.used < props.capacity) return props;
    }
    return list.find((p) => p.used < p.capacity) ?? null;
  }
}
