/**
 * The swarm: chasers (pink cones) and tanks (orange cubes), spawned in waves at the edges.
 */
import { BoxGeometry, ConeGeometry, Mesh, MeshStandardMaterial, RingGeometry, MeshBasicMaterial, type Scene, type Vector3 } from "three";

import { named, Pool, range, rng } from "../kit";
import { ARENA } from "./arena";
import { T } from "./tunables";

export type Enemy = { mesh: Mesh; hp: number; speed: number; radius: number; kind: "chaser" | "tank"; spawnIn: number; ring: Mesh };

export class Swarm {
  readonly pool: Pool<Enemy>;
  private readonly rand = rng(42);
  wave = 0;
  private toSpawn = 0;
  private spawnTimer = 0;

  constructor(private readonly scene: Scene) {
    const chaserGeo = new ConeGeometry(0.5, 1.1, 4);
    chaserGeo.rotateX(Math.PI / 2);
    const tankGeo = new BoxGeometry(1.2, 1.2, 1.2);
    const ringGeo = new RingGeometry(0.6, 0.8, 24);
    ringGeo.rotateX(-Math.PI / 2);
    this.pool = new Pool<Enemy>(
      () => {
        const mesh = named(new Mesh(chaserGeo, new MeshStandardMaterial({ color: T.colors.chaser, emissive: T.colors.chaser, emissiveIntensity: 1.4 })), "chaser");
        const ring = named(new Mesh(ringGeo, new MeshBasicMaterial({ color: "#ffd23f", transparent: true })), "spawn-ring");
        scene.add(mesh, ring);
        return { mesh, ring, hp: 1, speed: 4, radius: 0.55, kind: "chaser", spawnIn: 0 };
      },
      (e) => {
        e.mesh.visible = false;
        e.ring.visible = false;
      },
      120,
    );
    this.tankGeo = tankGeo;
    this.chaserGeo = chaserGeo;
  }

  private readonly tankGeo: BoxGeometry;
  private readonly chaserGeo: ConeGeometry;

  reset() {
    this.pool.releaseAll();
    this.wave = 0;
    this.toSpawn = 0;
  }

  get remaining() {
    return this.pool.active.size + this.toSpawn;
  }

  nextWave() {
    this.wave++;
    this.toSpawn = 4 + this.wave * 3;
  }

  private spawn(player: Vector3) {
    const e = this.pool.get();
    if (!e) return;
    const tank = this.wave >= 2 && this.rand() < T.swarm.tankChance;
    e.kind = tank ? "tank" : "chaser";
    named(e.mesh, e.kind);
    e.mesh.geometry = tank ? this.tankGeo : this.chaserGeo;
    const mat = e.mesh.material as MeshStandardMaterial;
    mat.color.set(tank ? T.colors.tank : T.colors.chaser);
    mat.emissive.set(tank ? T.colors.tank : T.colors.chaser);
    e.hp = tank ? 4 : 1;
    e.speed = tank ? T.swarm.tankSpeed : T.swarm.chaserSpeed + range(this.rand, -0.5, 0.5) + this.wave * 0.2;
    e.radius = tank ? 0.8 : 0.55;
    // Spawn on an edge, away from the player.
    let x = 0;
    let z = 0;
    do {
      const side = Math.floor(this.rand() * 4);
      const t = range(this.rand, -ARENA + 2, ARENA - 2);
      x = side < 2 ? t : side === 2 ? -ARENA + 2 : ARENA - 2;
      z = side < 2 ? (side === 0 ? -ARENA + 2 : ARENA - 2) : t;
    } while (Math.hypot(x - player.x, z - player.z) < 8);
    e.mesh.position.set(x, 0.6, z);
    e.ring.position.set(x, 0.05, z);
    e.spawnIn = 0.6;
    e.mesh.visible = false;
    e.ring.visible = true;
  }

  update(dt: number, player: Vector3, t: number) {
    if (this.toSpawn > 0) {
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0) {
        this.spawn(player);
        this.toSpawn--;
        this.spawnTimer = Math.max(0.25, 1.1 - this.wave * 0.1);
      }
    }
    for (const e of this.pool.active) {
      if (e.spawnIn > 0) {
        e.spawnIn -= dt;
        e.ring.scale.setScalar(1 + Math.sin(t * 20) * 0.15);
        if (e.spawnIn <= 0) {
          e.ring.visible = false;
          e.mesh.visible = true;
        }
        continue;
      }
      const dx = player.x - e.mesh.position.x;
      const dz = player.z - e.mesh.position.z;
      const d = Math.hypot(dx, dz) || 1;
      e.mesh.position.x += (dx / d) * e.speed * dt;
      e.mesh.position.z += (dz / d) * e.speed * dt;
      e.mesh.rotation.y = Math.atan2(dx, dz);
      if (e.kind === "tank") e.mesh.rotation.x += dt * 2;
    }
  }
}
