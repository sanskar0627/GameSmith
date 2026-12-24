/**
 * Arcade car: grip that slips in drifts, boost earned from drifting, sand slows you down.
 */
import { BoxGeometry, CylinderGeometry, Group, Mesh, MeshStandardMaterial, Vector3, type Scene } from "three";

import { named } from "../kit";
import { T } from "./tunables";

export class Car {
  readonly mesh = named(new Group(), "car");
  readonly velocity = new Vector3();
  heading = 0;
  speed = 0;
  drift = 0;
  boost = 0;
  boostTime = 0;
  private readonly wheels: Mesh[] = [];

  constructor(scene: Scene) {
    const paint = new MeshStandardMaterial({ color: T.colors.paint, metalness: 0.4, roughness: 0.35 });
    const body = named(new Mesh(new BoxGeometry(1.8, 0.55, 3.4), paint), "car-body");
    body.position.y = 0.6;
    const cabin = named(new Mesh(new BoxGeometry(1.4, 0.5, 1.5), new MeshStandardMaterial({ color: T.colors.cabin, roughness: 0.2 })), "car-cabin");
    cabin.position.set(0, 1.05, -0.2);
    const tire = new CylinderGeometry(0.38, 0.38, 0.35, 12);
    tire.rotateZ(Math.PI / 2);
    const rubber = new MeshStandardMaterial({ color: "#2a1d1d" });
    for (const [x, z] of [[-0.95, 1.1], [0.95, 1.1], [-0.95, -1.1], [0.95, -1.1]] as const) {
      const w = named(new Mesh(tire, rubber), "wheel");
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
    const top = (offRoad ? T.car.sandSpeed : T.car.topSpeed) + (this.boostTime > 0 ? T.car.boostSpeed : 0);
    const accel = throttle > 0 ? T.car.acceleration : throttle < 0 ? -30 : -6 * Math.sign(this.speed);
    this.speed = Math.max(-8, Math.min(top, this.speed + accel * dt));
    if (Math.abs(this.speed) > top) this.speed *= 0.97;
    const turn = steer * Math.min(1, Math.abs(this.speed) / 8) * (drifting ? T.car.driftSteering : T.car.steering);
    this.heading += turn * dt * Math.sign(this.speed || 1);
    const forward = new Vector3(Math.sin(this.heading), 0, Math.cos(this.heading));
    const desired = forward.multiplyScalar(this.speed);
    const grip = drifting ? T.car.driftGrip : T.car.grip;
    this.velocity.lerp(desired, Math.min(1, grip * dt));
    this.mesh.position.addScaledVector(this.velocity, dt);
    this.mesh.rotation.y = this.heading;
    const slip = this.velocity.clone().normalize().dot(new Vector3(Math.sin(this.heading), 0, Math.cos(this.heading)));
    this.drift = drifting && this.speed > 10 ? 1 - Math.max(0, slip) : 0;
    if (this.drift > 0.05) this.boost = Math.min(1, this.boost + dt * T.car.boostFill);
    if (boosting && this.boost > 0.25 && this.boostTime <= 0) {
      this.boostTime = this.boost * 2;
      this.boost = 0;
    }
    this.boostTime = Math.max(0, this.boostTime - dt);
    for (const w of this.wheels) w.rotation.x += this.speed * dt * 2.5;
    this.mesh.rotation.z = -steer * Math.min(0.08, this.speed / 300);
  }
}
