import { MathUtils, Vector3, type Object3D, type PerspectiveCamera } from "three";

import { juice } from "./juice";

export type FollowOptions = {
  offset?: Vector3;
  relative?: boolean;
  damping?: number;
  lookAhead?: number;
  lookHeight?: number;
};

export class FollowCamera {
  offset: Vector3;
  relative: boolean;
  damping: number;
  lookAhead: number;
  lookHeight: number;
  fovKick = 0;
  private readonly baseFov: number;
  private readonly last = new Vector3();
  private readonly velocity = new Vector3();
  private readonly look = new Vector3();
  private readonly desired = new Vector3();
  private readonly tmp = new Vector3();
  private readonly base = new Vector3();

  constructor(
    readonly camera: PerspectiveCamera,
    public target: Object3D,
    options: FollowOptions = {},
  ) {
    this.offset = options.offset?.clone() ?? new Vector3(0, 5, 9);
    this.relative = options.relative ?? false;
    this.damping = options.damping ?? 6;
    this.lookAhead = options.lookAhead ?? 0.25;
    this.lookHeight = options.lookHeight ?? 1;
    this.baseFov = camera.fov;
    this.last.copy(target.position);
    this.snap();
  }

  snap() {
    this.computeDesired();
    this.camera.position.copy(this.desired);
    this.base.copy(this.desired);
    this.look.copy(this.target.position).setY(this.target.position.y + this.lookHeight);
    this.camera.lookAt(this.look);
  }

  private computeDesired() {
    this.tmp.copy(this.offset);
    if (this.relative) this.tmp.applyAxisAngle(new Vector3(0, 1, 0), this.target.rotation.y);
    this.desired.copy(this.target.position).add(this.tmp);
  }

  update(dt: number) {
    if (dt <= 0) return;
    this.velocity.copy(this.target.position).sub(this.last).divideScalar(dt);
    this.last.copy(this.target.position);
    this.computeDesired();
    const k = 1 - Math.exp(-this.damping * dt);
    this.base.lerp(this.desired, k);
    this.camera.position.copy(this.base);
    const shake = juice.shakeAmount();
    if (shake > 0) this.camera.position.add(this.tmp.set((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake * 0.5));
    this.tmp.copy(this.target.position).addScaledVector(this.velocity, this.lookAhead);
    this.tmp.y = this.target.position.y + this.lookHeight;
    this.look.lerp(this.tmp, Math.min(1, k * 1.5));
    this.camera.lookAt(this.look);
    if (this.fovKick !== 0 || this.camera.fov !== this.baseFov) {
      this.camera.fov = MathUtils.lerp(this.camera.fov, this.baseFov + this.fovKick, k);
      this.camera.updateProjectionMatrix();
      this.fovKick *= Math.exp(-3 * dt);
    }
  }
}

export function frameArea(camera: PerspectiveCamera, center: Vector3, size: number, direction = new Vector3(0, 1, 0.8)) {
  const fov = MathUtils.degToRad(camera.fov);
  const fit = size / 2 / Math.tan(fov / 2) / Math.min(1, camera.aspect);
  camera.position.copy(center).addScaledVector(direction.clone().normalize(), fit * 1.15);
  camera.lookAt(center);
}
