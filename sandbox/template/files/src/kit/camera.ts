import { MathUtils, Vector3, type Object3D, type PerspectiveCamera } from "three";

import { juice } from "./juice";

/**
 * Smooth follow camera. Frame-rate independent damping, look-ahead in the
 * direction of travel, optional FOV kick. Pair with juice.shake for impacts.
 *
 *   const rig = new FollowCamera(game.camera, player.mesh, { offset: new Vector3(0, 4, 8) });
 *   game.onUpdate((dt) => rig.update(dt));
 */
export type FollowOptions = {
  /** Camera position relative to the target (world space unless `relative`). */
  offset?: Vector3;
  /** Rotate the offset with the target's yaw (chase cams for cars/ships). */
  relative?: boolean;
  /** Higher = snappier (per second). */
  damping?: number;
  /** Seconds of target velocity to look ahead. */
  lookAhead?: number;
  /** Extra height for the look-at point. */
  lookHeight?: number;
};

export class FollowCamera {
  offset: Vector3;
  relative: boolean;
  damping: number;
  lookAhead: number;
  lookHeight: number;
  /** Added to the base FOV, eased back to 0 (boosts, speed). */
  fovKick = 0;
  private readonly baseFov: number;
  private readonly last = new Vector3();
  private readonly velocity = new Vector3();
  private readonly look = new Vector3();
  private readonly desired = new Vector3();
  private readonly tmp = new Vector3();
  /** Smoothed position before shake. */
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

  /** Jump straight to the desired pose (level start, respawn). */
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

/** Places the camera so a box of `size` around `center` fills the view (puzzles, boards). */
export function frameArea(camera: PerspectiveCamera, center: Vector3, size: number, direction = new Vector3(0, 1, 0.8)) {
  const fov = MathUtils.degToRad(camera.fov);
  const fit = size / 2 / Math.tan(fov / 2) / Math.min(1, camera.aspect);
  camera.position.copy(center).addScaledVector(direction.clone().normalize(), fit * 1.15);
  camera.lookAt(center);
}
