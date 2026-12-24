/**
 * Toon-shaded board view: walls, pads, crates and the courier, with tweened moves.
 */
import { BoxGeometry, CylinderGeometry, Group, Mesh, MeshToonMaterial, SphereGeometry, type Scene } from "three";

import { addOutline, ease, juice, makeToonRamp, named } from "../kit";
import type { Board } from "./board";
import { T } from "./tunables";

const ramp = makeToonRamp(3);
const toon = (color: string) => new MeshToonMaterial({ color, gradientMap: ramp });

export class BoardView {
  readonly root = named(new Group(), "board");
  private crates: Mesh[] = [];
  private readonly courier: Group;
  private readonly crateOff = toon(T.colors.crate);
  private readonly crateOn = toon(T.colors.crateOnPad);

  constructor(scene: Scene) {
    scene.add(this.root);
    this.courier = named(new Group(), "courier");
    const body = new Mesh(new CylinderGeometry(0.28, 0.34, 0.6, 12), toon(T.colors.courier));
    body.position.y = 0.3;
    const head = new Mesh(new SphereGeometry(0.24, 16, 12), toon("#ffe0bd"));
    head.position.y = 0.78;
    if (T.outlines) {
      addOutline(body, 0.05);
      addOutline(head, 0.05);
    }
    this.courier.add(body, head);
  }

  build(board: Board) {
    this.root.clear();
    juice.clear();
    const floorMat = toon(T.colors.floor);
    const wallMat = toon(T.colors.wall);
    const padMat = toon(T.colors.pad);
    const tile = new BoxGeometry(0.96, 0.2, 0.96);
    const wallGeo = new BoxGeometry(1, 0.9, 1);
    for (let y = 0; y < board.height; y++) {
      for (let x = 0; x < board.width; x++) {
        const c = board.cell(x, y);
        const m = named(new Mesh(c === "wall" ? wallGeo : tile, c === "wall" ? wallMat : floorMat), c === "wall" ? "wall" : "floor-tile");
        m.position.set(x, c === "wall" ? 0.35 : -0.1, y);
        this.root.add(m);
        if (c === "pad") {
          const pad = named(new Mesh(new CylinderGeometry(0.3, 0.3, 0.04, 20), padMat), "pad");
          pad.position.set(x, 0.02, y);
          this.root.add(pad);
        }
      }
    }
    const crateGeo = new BoxGeometry(0.8, 0.8, 0.8);
    this.crates = board.state.crates.map((c) => {
      const m = named(new Mesh(crateGeo, this.crateOff), "crate");
      if (T.outlines) addOutline(m, 0.04);
      m.position.set(c.x, 0.4, c.y);
      this.root.add(m);
      juice.popIn(m, 0.3);
      return m;
    });
    this.root.add(this.courier);
    this.sync(board, false);
  }

  /** Moves meshes to the board state, tweened. */
  sync(board: Board, animate = true) {
    const go = (obj: Group | Mesh, x: number, z: number) => {
      if (!animate) return obj.position.set(x, obj.position.y, z);
      const fx = obj.position.x;
      const fz = obj.position.z;
      juice.tween(T.feel.moveTween, (k) => obj.position.set(fx + (x - fx) * k, obj.position.y, fz + (z - fz) * k), undefined, ease.outBack);
    };
    go(this.courier, board.state.player.x, board.state.player.y);
    board.state.crates.forEach((c, i) => {
      const m = this.crates[i]!;
      go(m, c.x, c.y);
      m.material = board.onPad(i) ? this.crateOn : this.crateOff;
    });
  }

  bump(dx: number, dy: number) {
    const base = this.courier.position.clone();
    juice.tween(0.15, (k) => this.courier.position.set(base.x + Math.sin(k * Math.PI) * dx * 0.15, base.y, base.z + Math.sin(k * Math.PI) * dy * 0.15));
  }

  face(dx: number, dy: number) {
    this.courier.rotation.y = Math.atan2(dx, dy);
  }

  get courierMesh() {
    return this.courier;
  }
}
