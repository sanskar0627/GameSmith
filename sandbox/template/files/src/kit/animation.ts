import {
  AnimationMixer,
  LoopOnce,
  LoopRepeat,
  MathUtils,
  Quaternion,
  Vector3,
  VectorKeyframeTrack,
  type AnimationAction,
  type AnimationClip,
  type Object3D,
} from "three";
import { clone as skeletonClone } from "three/examples/jsm/utils/SkeletonUtils.js";

/**
 * Skeletal animation on top of THREE.AnimationMixer: named states with
 * crossfades, one-shots that return to the loop, a 1D locomotion blend
 * synced to speed, and root motion removed (the game moves the character).
 *
 *   const anim = new AnimationController(model, gltf.animations, {
 *     states: { idle: "Idle", run: "Run", jump: { clip: "Jump", loop: false } },
 *   });
 *   anim.locomotion([["idle", 0], ["walk", 1.6], ["run", 5]]);   // weights by speed
 *   game.onUpdate((dt) => { anim.setSpeed(hero.speed); anim.update(dt); });
 *   anim.oneShot("attack");   // plays once, then back to locomotion
 */

export type StateSpec = string | { clip: string; loop?: boolean; speed?: number };

export type AnimationOptions = {
  /** State name -> clip name (or spec). Default: every clip is a state with its own name (lower-cased too). */
  states?: Record<string, StateSpec>;
  /** Crossfade seconds (default 0.2). */
  fade?: number;
  /** First state to play. */
  initial?: string;
  /** Keep the clips' root translation (default false: x/z root motion stripped, bob kept). */
  rootMotion?: boolean;
};

type State = { action: AnimationAction; loop: boolean; speed: number; weight: number; target: number };

export class AnimationController {
  readonly mixer: AnimationMixer;
  /** Current looping state (or the one-shot playing). */
  current = "";
  fade: number;
  private readonly states = new Map<string, State>();
  private loco: { name: string; at: number }[] | null = null;
  private speed = 0;
  private rate = Infinity;
  private shot: { name: string; then: string | null; done?: () => void } | null = null;

  constructor(
    readonly root: Object3D,
    clips: AnimationClip[],
    options: AnimationOptions = {},
  ) {
    this.mixer = new AnimationMixer(root);
    this.fade = options.fade ?? 0.2;
    const byName = new Map(clips.map((c) => [c.name, c]));
    const lower = (n: string) => n.toLowerCase();
    const findClip = (name: string) => byName.get(name) ?? clips.find((c) => lower(c.name) === lower(name)) ?? clips.find((c) => lower(c.name).includes(lower(name)));
    const specs: Record<string, StateSpec> = options.states ?? Object.fromEntries(clips.flatMap((c) => [[c.name, c.name], [lower(c.name), c.name]]));
    for (const [state, spec] of Object.entries(specs)) {
      const s = typeof spec === "string" ? { clip: spec } : spec;
      const found = findClip(s.clip);
      if (!found) continue;
      const clip = options.rootMotion ? found : stripRootMotion(found.clone());
      const action = this.mixer.clipAction(clip);
      const loop = s.loop ?? true;
      action.setLoop(loop ? LoopRepeat : LoopOnce, loop ? Infinity : 1);
      action.clampWhenFinished = !loop;
      this.states.set(state, { action, loop, speed: s.speed ?? 1, weight: 0, target: 0 });
    }
    this.mixer.addEventListener("finished", (e) => {
      const shot = this.shot;
      if (!shot || (e as unknown as { action: AnimationAction }).action !== this.states.get(shot.name)?.action) return;
      this.shot = null;
      shot.done?.();
      if (shot.then) this.play(shot.then);
      else if (this.loco) this.applyLocomotion(this.fade);
    });
    const first = options.initial ?? (this.states.has("idle") ? "idle" : this.states.keys().next().value);
    if (first) this.play(first, 0);
  }

  has(state: string) {
    return this.states.has(state);
  }

  /** State names available (handy when exploring an asset's clips). */
  get names() {
    return [...this.states.keys()];
  }

  /** Crossfade to a looping state. Leaves locomotion blending until locomotion() is called again. */
  play(state: string, fade = this.fade) {
    if (!this.states.has(state)) return;
    if (this.loco && !this.loco.some((l) => l.name === state)) this.loco = null;
    this.shot = null;
    this.setTargets([[state, 1]], fade);
    this.current = state;
  }

  /** Plays a state once, then returns to `then` (or the locomotion blend / previous loop). */
  oneShot(state: string, options: { fade?: number; then?: string; speed?: number; onDone?: () => void } = {}) {
    const s = this.states.get(state);
    if (!s) return;
    const back = options.then ?? (this.loco ? null : this.current);
    s.action.reset();
    s.action.setLoop(LoopOnce, 1);
    s.action.clampWhenFinished = true;
    s.action.timeScale = (options.speed ?? 1) * s.speed;
    this.shot = { name: state, then: back === state ? null : back, done: options.onDone };
    this.setTargets([[state, 1]], options.fade ?? Math.min(this.fade, 0.12));
    this.current = state;
  }

  /** True while a one-shot is playing (lock movement during attacks if needed). */
  get busy() {
    return this.shot !== null;
  }

  /**
   * 1D blend by speed: [["idle", 0], ["walk", 1.6], ["run", 5]] (speeds in m/s
   * at which each clip looks right). Playback rate follows the speed so feet don't slide.
   */
  locomotion(points: [state: string, speed: number][]) {
    this.loco = points.filter(([n]) => this.states.has(n)).map(([name, at]) => ({ name, at })).sort((a, b) => a.at - b.at);
    if (!this.shot) this.applyLocomotion(this.fade);
  }

  setSpeed(speed: number) {
    this.speed = Math.max(0, speed);
  }

  /** Current blend weight of a state (0..1). */
  weight(state: string) {
    return this.states.get(state)?.weight ?? 0;
  }

  update(dt: number) {
    if (this.loco && !this.shot) this.applyLocomotion(this.fade);
    const step = this.rate * dt;
    for (const s of this.states.values()) {
      if (s.weight === s.target) continue;
      s.weight += MathUtils.clamp(s.target - s.weight, -step, step);
      this.apply(s);
    }
    this.mixer.update(dt);
  }

  private apply(s: State) {
    if (s.weight <= 0 && s.target <= 0) {
      s.weight = 0;
      s.action.stop();
      return;
    }
    s.action.enabled = true;
    s.action.setEffectiveWeight(s.weight);
  }

  private applyLocomotion(fade: number) {
    const pts = this.loco!;
    if (pts.length === 0) return;
    let i = 0;
    while (i < pts.length - 1 && this.speed > pts[i + 1]!.at) i++;
    const a = pts[i]!;
    const b = pts[Math.min(i + 1, pts.length - 1)]!;
    const k = b === a || b.at === a.at ? 0 : MathUtils.clamp((this.speed - a.at) / (b.at - a.at), 0, 1);
    const weights: [string, number][] = [[a.name, 1 - k]];
    if (b !== a) weights.push([b.name, k]);
    // Speed sync: moving clips play at speed / their natural speed.
    for (const [name] of weights) {
      const p = pts.find((x) => x.name === name)!;
      const s = this.states.get(name)!;
      s.action.timeScale = s.speed * (p.at > 0 ? MathUtils.clamp(this.speed / p.at, 0.5, 2) : 1);
    }
    this.current = k < 0.5 ? a.name : b.name;
    this.setTargets(weights, fade);
  }

  private setTargets(weights: [string, number][], fade: number) {
    this.rate = fade > 0 ? 1 / fade : Infinity;
    for (const [name, s] of this.states) {
      s.target = weights.find(([n]) => n === name)?.[1] ?? 0;
      if (s.target > 0 && !s.action.isRunning() && !(this.shot && this.shot.name === name && s.action.time > 0)) {
        if (s.loop) s.action.setLoop(LoopRepeat, Infinity);
        s.action.enabled = true;
        s.action.paused = false;
        s.action.play();
      }
      if (fade <= 0) {
        s.weight = s.target;
        this.apply(s);
      }
    }
  }
}

/** Removes horizontal root translation from a clip (keeps vertical bob). Works in place, returns the clip. */
export function stripRootMotion(clip: AnimationClip, rootName?: string): AnimationClip {
  const track = clip.tracks.find((t) => t.name.endsWith(".position") && (rootName ? t.name.startsWith(`${rootName}.`) : /hips|root|pelvis|armature/i.test(t.name)));
  if (!(track instanceof VectorKeyframeTrack)) return clip;
  const v = track.values;
  const x0 = v[0]!;
  const z0 = v[2]!;
  for (let i = 0; i < v.length; i += 3) {
    v[i] = x0;
    v[i + 2] = z0;
  }
  return clip;
}

/** Deep clone that keeps skinned meshes bound to their own skeleton (many enemies from one GLB). */
export function cloneModel<T extends Object3D>(source: T): T {
  return skeletonClone(source) as T;
}

const tmpV = new Vector3();
const tmpQ = new Quaternion();
const UP = new Vector3(0, 1, 0);

/**
 * Procedural animation that layers on top of clips or primitive models.
 * All helpers are frame-rate independent. Call them after anim.update().
 */
export const procedural = {
  /** Turns `obj` (e.g. a head bone) toward a world point, limited to maxAngle radians, smoothed by speed (per second). */
  lookAt(obj: Object3D, target: Vector3, dt: number, speed = 8, maxAngle = 1.2) {
    const parent = obj.parent;
    obj.getWorldPosition(tmpV);
    const dir = target.clone().sub(tmpV).normalize();
    if (parent) {
      parent.getWorldQuaternion(tmpQ).invert();
      dir.applyQuaternion(tmpQ);
    }
    const yaw = MathUtils.clamp(Math.atan2(dir.x, dir.z), -maxAngle, maxAngle);
    const pitch = MathUtils.clamp(-Math.asin(MathUtils.clamp(dir.y, -1, 1)), -maxAngle * 0.6, maxAngle * 0.6);
    const want = new Quaternion().setFromAxisAngle(UP, yaw).multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), pitch));
    obj.quaternion.slerp(want, 1 - Math.exp(-speed * dt));
  },
  /** Rotates obj's yaw to face a horizontal direction (movement), smoothly. */
  face(obj: Object3D, dx: number, dz: number, dt: number, speed = 12) {
    if (dx * dx + dz * dz < 1e-6) return;
    const want = Math.atan2(dx, dz);
    let d = want - obj.rotation.y;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    obj.rotation.y += d * (1 - Math.exp(-speed * dt));
  },
  /** Idle bob and sway around a remembered base height: call every frame with elapsed time. */
  bob(obj: Object3D, t: number, amplitude = 0.08, frequency = 1.6, sway = 0.04) {
    const base = (obj.userData.bobBase ??= obj.position.y) as number;
    obj.position.y = base + Math.sin(t * frequency * Math.PI * 2) * amplitude;
    obj.rotation.z = Math.sin(t * frequency * Math.PI) * sway;
  },
  /** Leans (roll) into turns and pitches with acceleration: pass turn rate (rad/s) and forward acceleration. */
  lean(obj: Object3D, turnRate: number, accel: number, dt: number, maxRoll = 0.35, maxPitch = 0.15) {
    const k = 1 - Math.exp(-8 * dt);
    obj.rotation.z += (MathUtils.clamp(-turnRate * 0.12, -maxRoll, maxRoll) - obj.rotation.z) * k;
    obj.rotation.x += (MathUtils.clamp(accel * 0.02, -maxPitch, maxPitch) - obj.rotation.x) * k;
  },
  /** Breathing scale pulse (chests, idle enemies, pickups). */
  breathe(obj: Object3D, t: number, amount = 0.03, frequency = 0.5) {
    const s = 1 + Math.sin(t * frequency * Math.PI * 2) * amount;
    obj.scale.set(1 + (s - 1) * 0.5, s, 1 + (s - 1) * 0.5);
  },
  /** Stretch along velocity when moving fast, squash on landing: pass vertical speed. */
  stretch(obj: Object3D, vy: number, amount = 0.04, max = 0.25) {
    const s = MathUtils.clamp(Math.abs(vy) * amount, 0, max);
    obj.scale.set(1 - s * 0.5, 1 + s, 1 - s * 0.5);
  },
};
