/**
 * The hopper: a round little critter driven by the kit PlatformerBody.
 */
import { CapsuleGeometry, Group, Mesh, MeshStandardMaterial, SphereGeometry, type Scene } from "three";

import { juice, named, PlatformerBody, sfx, type Palette } from "../kit";

export class Player {
  readonly body: PlatformerBody;
  readonly mesh = named(new Group(), "player");

  constructor(scene: Scene, palette: Palette, spawn: { x: number; y: number; z: number }) {
    this.body = new PlatformerBody(spawn.x, spawn.y, spawn.z, { x: 0.8, y: 1.1, z: 0.8 });
    this.body.speed = 6.5;
    const skin = new Mesh(new CapsuleGeometry(0.4, 0.3, 4, 10), new MeshStandardMaterial({ color: palette.primary, flatShading: true }));
    skin.castShadow = true;
    const eyeMat = new MeshStandardMaterial({ color: "#2b1d33" });
    for (const x of [-0.14, 0.14]) {
      const eye = new Mesh(new SphereGeometry(0.07, 8, 6), eyeMat);
      eye.position.set(x, 0.18, -0.36);
      skin.add(eye);
    }
    this.mesh.add(skin);
    scene.add(this.mesh);
    this.body.onLand = (speed) => {
      juice.squash(this.mesh, Math.min(0.45, speed / 30));
      sfx.land();
    };
  }

  respawn(spawn: { x: number; y: number; z: number }) {
    this.body.position.x = spawn.x;
    this.body.position.y = spawn.y;
    this.body.position.z = spawn.z;
    this.body.velocity = { x: 0, y: 0, z: 0 };
  }

  sync(dt: number) {
    const p = this.body.position;
    this.mesh.position.set(p.x, p.y - 0.15, p.z);
    const vx = this.body.velocity.x;
    const vz = this.body.velocity.z;
    if (Math.hypot(vx, vz) > 0.5) {
      const target = Math.atan2(-vx, -vz);
      this.mesh.rotation.y += Math.atan2(Math.sin(target - this.mesh.rotation.y), Math.cos(target - this.mesh.rotation.y)) * Math.min(1, dt * 12);
    }
  }
}
