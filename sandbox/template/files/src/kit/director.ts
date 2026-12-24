import { CatmullRomCurve3, MathUtils, Object3D, Quaternion, Vector3, type PerspectiveCamera } from "three";

import type { Game } from "./engine";
import type { FollowCamera } from "./camera";
import { makeNoise2D } from "./terrain";

/**
 * Camera director: shots and cinematic feel on top of the game camera.
 * - rail(points, { seconds, lookAt }): fly-through intros and level previews.
 * - orbit(target, { radius, height, speed }): slow turntable for title screens.
 * - follow(): hands control back to a FollowCamera (blends smoothly).
 * - shake(trauma), kick(fovDegrees), slowMo(scale, seconds), punch(amount).
 * Shots blend into each other over `blend` seconds.
 *
 *   const director = new CameraDirector(game, { follow: rig });
 *   director.orbit(player, { radius: 8 });           // title screen
 *   flow.on("start", () => director.follow());
 *   onHit: director.shake(0.5); director.slowMo(0.25, 0.4);
 *   game.onUpdate(() => director.update());          // instead of rig.update(dt)
 */

type Shot =
  | { kind: "follow" }
  | { kind: "rail"; curve: CatmullRomCurve3; seconds: number; t: number; lookAt?: Object3D | Vector3; loop: boolean; done?: () => void; ease: (k: number) => number }
  | { kind: "orbit"; target: Object3D | Vector3; radius: number; height: number; speed: number; angle: number }
  | { kind: "static"; position: Vector3; lookAt: Vector3 };

const smooth = (k: number) => k * k * (3 - 2 * k);
const at = (t: Object3D | Vector3, out: Vector3) => (t instanceof Object3D ? t.getWorldPosition(out) : out.copy(t));

export class CameraDirector {
  readonly camera: PerspectiveCamera;
  /** The FollowCamera used by follow() (optional). */
  rig: FollowCamera | null;
  /** Seconds to blend between shots (default 0.8). */
  blend: number;
  /** 0..1 shake energy; decays by `traumaDecay` per second. Shake = trauma squared. */
  trauma = 0;
  traumaDecay = 1.4;
  /** Max shake offset (units) and roll (radians) at trauma 1. */
  maxShake = 0.35;
  maxRoll = 0.06;
  private shot: Shot = { kind: "follow" };
  private blendT = 1;
  private blendLen = 0.8;
  private readonly fromP = new Vector3();
  private readonly fromQ = new Quaternion();
  private readonly baseFov: number;
  private fovKick = 0;
  private slow: { scale: number; hold: number; t: number } | null = null;
  private time = 0;
  private readonly noise = makeNoise2D(7);
  private readonly tmp = new Vector3();
  private readonly tmp2 = new Vector3();
  private readonly look = new Object3D();

  constructor(
    private readonly game: Game,
    options: { follow?: FollowCamera; blend?: number } = {},
  ) {
    this.camera = game.camera;
    this.rig = options.follow ?? null;
    this.blend = options.blend ?? 0.8;
    this.baseFov = game.camera.fov;
  }

  /** Current shot kind. */
  get mode() {
    return this.shot.kind;
  }

  private cut(shot: Shot, blend: number) {
    this.fromP.copy(this.camera.position);
    this.fromQ.copy(this.camera.quaternion);
    this.shot = shot;
    this.blendT = blend > 0 ? 0 : 1;
    this.blendLen = Math.max(blend, 1e-3);
  }

  follow(blend = this.blend) {
    this.rig?.snap();
    this.cut({ kind: "follow" }, blend);
  }

  /** Flies along a smooth path through points; looks at lookAt or along the path. */
  rail(points: Vector3[], options: { seconds?: number; lookAt?: Object3D | Vector3; loop?: boolean; blend?: number; onDone?: () => void; ease?: (k: number) => number } = {}) {
    const curve = new CatmullRomCurve3(points, options.loop ?? false, "centripetal");
    this.cut({ kind: "rail", curve, seconds: options.seconds ?? 4, t: 0, lookAt: options.lookAt, loop: options.loop ?? false, done: options.onDone, ease: options.ease ?? smooth }, options.blend ?? 0);
  }

  orbit(target: Object3D | Vector3, options: { radius?: number; height?: number; speed?: number; blend?: number } = {}) {
    this.cut({ kind: "orbit", target, radius: options.radius ?? 9, height: options.height ?? 3.5, speed: options.speed ?? 0.25, angle: Math.atan2(this.camera.position.x, this.camera.position.z) }, options.blend ?? this.blend);
  }

  /** Holds a fixed camera (cutscene beat, death cam). */
  hold(position: Vector3, lookAt: Vector3, blend = this.blend) {
    this.cut({ kind: "static", position: position.clone(), lookAt: lookAt.clone() }, blend);
  }

  /** Adds shake energy (0.2 small bump, 0.5 hit, 1 explosion). */
  shake(trauma = 0.4) {
    this.trauma = Math.min(1, this.trauma + trauma);
  }

  /** Widens the FOV by degrees, easing back (boost, dash, landing). Negative zooms in. */
  kick(degrees = 8) {
    this.fovKick += degrees;
  }

  /** Quick zoom-in punch for impacts. */
  punch(amount = 0.6) {
    this.kick(-6 * amount);
    this.shake(0.25 * amount);
  }

  /** Slow motion: game.timeScale drops to `scale`, holds, then eases back to 1 (real seconds). */
  slowMo(scale = 0.3, seconds = 0.5) {
    this.slow = { scale, hold: seconds, t: 0 };
    this.game.timeScale = scale;
  }

  /** Call once per frame (uses real time, so it works during slow motion). */
  update(realDt = this.game.rawDelta) {
    const dt = realDt;
    this.time += dt;
    const cam = this.camera;
    const shot = this.shot;
    switch (shot.kind) {
      case "follow":
        // The rig follows the game world, so it runs on scaled time.
        this.rig?.update(dt * this.game.timeScale);
        break;
      case "rail": {
        shot.t += dt / shot.seconds;
        if (shot.t >= 1) {
          if (shot.loop) shot.t %= 1;
          else {
            shot.t = 1;
            const done = shot.done;
            shot.done = undefined;
            done?.();
          }
        }
        const k = shot.loop ? shot.t : shot.ease(shot.t);
        shot.curve.getPointAt(k, cam.position);
        if (shot.lookAt) cam.lookAt(at(shot.lookAt, this.tmp));
        else cam.lookAt(shot.curve.getPointAt(Math.min(1, k + 0.01), this.tmp));
        break;
      }
      case "orbit": {
        shot.angle += shot.speed * dt;
        const c = at(shot.target, this.tmp);
        cam.position.set(c.x + Math.sin(shot.angle) * shot.radius, c.y + shot.height, c.z + Math.cos(shot.angle) * shot.radius);
        cam.lookAt(c.x, c.y + 1, c.z);
        break;
      }
      case "static":
        cam.position.copy(shot.position);
        cam.lookAt(shot.lookAt);
        break;
    }
    if (this.blendT < 1) {
      this.blendT = Math.min(1, this.blendT + dt / this.blendLen);
      const k = smooth(this.blendT);
      this.tmp2.copy(cam.position);
      cam.position.lerpVectors(this.fromP, this.tmp2, k);
      this.look.quaternion.copy(cam.quaternion);
      cam.quaternion.slerpQuaternions(this.fromQ, this.look.quaternion, k);
    }
    // Trauma shake: smooth noise, not random jitter.
    if (this.trauma > 0) {
      const s = this.trauma * this.trauma;
      const t = this.time * 22;
      cam.position.x += this.noise(t, 1.3) * this.maxShake * s;
      cam.position.y += this.noise(t, 7.1) * this.maxShake * s;
      cam.rotateZ(this.noise(t, 13.7) * this.maxRoll * s);
      this.trauma = Math.max(0, this.trauma - this.traumaDecay * dt);
    }
    if (this.fovKick !== 0 || cam.fov !== this.baseFov) {
      cam.fov = MathUtils.lerp(cam.fov, this.baseFov + this.fovKick, 1 - Math.exp(-10 * dt));
      this.fovKick *= Math.exp(-4 * dt);
      if (Math.abs(this.fovKick) < 0.01 && Math.abs(cam.fov - this.baseFov) < 0.01) {
        this.fovKick = 0;
        cam.fov = this.baseFov;
      }
      cam.updateProjectionMatrix();
    }
    if (this.slow) {
      const sl = this.slow;
      sl.t += dt;
      if (sl.t > sl.hold) {
        const k = Math.min(1, (sl.t - sl.hold) / 0.35);
        this.game.timeScale = MathUtils.lerp(sl.scale, 1, smooth(k));
        if (k >= 1) this.slow = null;
      }
    }
  }
}
