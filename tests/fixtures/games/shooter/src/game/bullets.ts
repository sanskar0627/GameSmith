/**
 * Pooled plasma bolts.
 */
import { Mesh, MeshBasicMaterial, SphereGeometry, Vector3, type Scene } from "three";

import { named, Pool } from "../kit";
import { ARENA } from "./arena";
import { T } from "./tunables";

export type Bullet = { mesh: Mesh; vel: Vector3; life: number };

export class Bullets {
  readonly pool: Pool<Bullet>;

  constructor(scene: Scene) {
    const geo = new SphereGeometry(0.18, 8, 6);
    const mat = new MeshBasicMaterial({ color: T.colors.bullet });
    this.pool = new Pool<Bullet>(
      () => {
        const mesh = named(new Mesh(geo, mat), "bullet");
        scene.add(mesh);
        return { mesh, vel: new Vector3(), life: 0 };
      },
      (b) => (b.mesh.visible = false),
      80,
    );
  }

  fire(from: Vector3, dir: Vector3) {
    const b = this.pool.get();
    if (!b) return;
    b.mesh.visible = true;
    b.mesh.position.copy(from).setY(0.6);
    b.vel.copy(dir).setY(0).normalize().multiplyScalar(T.ship.bulletSpeed);
    b.life = 1.2;
  }

  update(dt: number) {
    for (const b of [...this.pool.active]) {
      b.mesh.position.addScaledVector(b.vel, dt);
      b.life -= dt;
      if (b.life <= 0 || Math.abs(b.mesh.position.x) > ARENA || Math.abs(b.mesh.position.z) > ARENA) this.pool.release(b);
    }
  }
}
