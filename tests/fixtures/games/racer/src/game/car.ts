/**
 * Arcade car: grip that slips in drifts, boost earned from drifting, sand slows you down.
 */
import { BoxGeometry, CylinderGeometry, Group, Mesh, MeshStandardMaterial, Vector3, type Scene } from "three";

export class Car {
  readonly mesh = new Group();
  readonly velocity = new Vector3();
  heading = 0;
  speed = 0;
  drift = 0;
  boost = 0;
  boostTime = 0;
  private readonly wheels: Mesh[] = [];

  constructor(scene: Scene) {
    const paint = new MeshStandardMaterial({ color: "#2d6a8e", metalness: 0.4, roughness: 0.35 });
    const body = new Mesh(new BoxGeometry(1.8, 0.55, 3.4), paint);
    body.position.y = 0.6;
    const cabin = new Mesh(new BoxGeometry(1.4, 0.5, 1.5), new MeshStandardMaterial({ color: "#ffe3a3", roughness: 0.2 }));
    cabin.position.set(0, 1.05, -0.2);
    const tire = new CylinderGeometry(0.38, 0.38, 0.35, 12);
    tire.rotateZ(Math.PI / 2);
    const rubber = new MeshStandardMaterial({ color: "#2a1d1d" });
    for (const [x, z] of [[-0.95, 1.1], [0.95, 1.1], [-0.95, -1.1], [0.95, -1.1]] as const) {
      const w = new Mesh(tire, rubber);
      w.position.set(x, 0.38, z);
      this.wheels.push(w);
      this.mesh.add(w);
    }
    body.castShadow = cabin.castShadow = true;
    this.mesh.add(body, cabin);
    scene.add(this.mesh);
  }

  reset(at: Vector3, heading: number) {
    this.mesh.position.copy(at);
    this.heading = heading;
    this.velocity.set(0, 0, 0);
    this.speed = 0;
    this.boost = 0;
  }

  update(dt: number, throttle: number, steer: number, drifting: boolean, boosting: boolean, offRoad: boolean) {
    const top = (offRoad ? 14 : 32) + (this.boostTime > 0 ? 12 : 0);
    const accel = throttle > 0 ? 22 : throttle < 0 ? -30 : -6 * Math.sign(this.speed);
    this.speed = Math.max(-8, Math.min(top, this.speed + accel * dt));
    if (Math.abs(this.speed) > top) this.speed *= 0.97;
    const turn = steer * Math.min(1, Math.abs(this.speed) / 8) * (drifting ? 2.6 : 1.8);
    this.heading += turn * dt * Math.sign(this.speed || 1);
    const forward = new Vector3(Math.sin(this.heading), 0, Math.cos(this.heading));
    const desired = forward.multiplyScalar(this.speed);
    const grip = drifting ? 2.2 : 9;
    this.velocity.lerp(desired, Math.min(1, grip * dt));
    this.mesh.position.addScaledVector(this.velocity, dt);
    this.mesh.rotation.y = this.heading;
    const slip = this.velocity.clone().normalize().dot(new Vector3(Math.sin(this.heading), 0, Math.cos(this.heading)));
    this.drift = drifting && this.speed > 10 ? 1 - Math.max(0, slip) : 0;
    if (this.drift > 0.05) this.boost = Math.min(1, this.boost + dt * 0.5);
    if (boosting && this.boost > 0.25 && this.boostTime <= 0) {
      this.boostTime = this.boost * 2;
      this.boost = 0;
    }
    this.boostTime = Math.max(0, this.boostTime - dt);
    for (const w of this.wheels) w.rotation.x += this.speed * dt * 2.5;
    this.mesh.rotation.z = -steer * Math.min(0.08, this.speed / 300);
  }
}
