import { AnimationAction, AnimationMixer, LoopOnce, LoopRepeat, Object3D } from "three";

import type { Model } from "../kit";

/**
 * Named animation states over a library model's clips, with crossfades.
 * Clip names differ between packs, so each state lists candidates:
 * Quaternius uses "Run"/"Jump"/"Roll"/"Death", Kenney "sprint"/"jump"/"die".
 */

export type State = "idle" | "run" | "jump" | "roll" | "fall" | "hit" | "death" | "cheer";

export const CLIP_NAMES: Record<State, (string | RegExp)[]> = {
  idle: ["Idle", "idle", /idle/i, "static"],
  run: ["Run", "run", "sprint", "Robot_Running", /run/i, "walk"],
  jump: ["Jump", "jump", "Robot_Jump", /jump/i],
  roll: ["Roll", "roll", "slide", /roll|slide/i],
  fall: ["fall", "Fall", /fall/i],
  hit: ["RecieveHit", "hit", /hit|hurt|negative/i],
  death: ["Death", "die", "Defeat", "Robot_Death", /death|die|defeat/i],
  cheer: ["Victory", "positive", "dance", "Robot_Dance", /victory|dance|wave/i],
};

export class Animator {
  readonly mixer: AnimationMixer;
  private actions = new Map<State, AnimationAction>();
  private current: State | null = null;
  private returnTo: State = "run";

  constructor(root: Object3D, model: Model) {
    this.mixer = new AnimationMixer(root);
    for (const state of Object.keys(CLIP_NAMES) as State[]) {
      const clip = model.clip(...CLIP_NAMES[state]);
      if (clip) this.actions.set(state, this.mixer.clipAction(clip));
    }
    this.mixer.addEventListener("finished", (e) => {
      const finished = [...this.actions.entries()].find(([, a]) => a === e.action)?.[0];
      if (finished && finished === this.current && finished !== "death") this.play(this.returnTo);
    });
  }

  has(state: State) {
    return this.actions.has(state);
  }

  get state() {
    return this.current;
  }

  /** Crossfades to a state. One-shot states (jump, roll, hit) return to `then` when done. */
  play(state: State, { fade = 0.12, timeScale = 1, once, then = "run" as State } = {} as { fade?: number; timeScale?: number; once?: boolean; then?: State }) {
    const next = this.actions.get(state);
    if (!next) return false;
    const oneShot = once ?? ["jump", "roll", "hit", "death", "cheer"].includes(state);
    if (this.current === state && !oneShot) {
      next.timeScale = timeScale;
      return true;
    }
    const prev = this.current ? this.actions.get(this.current) : undefined;
    next.reset();
    next.setLoop(oneShot ? LoopOnce : LoopRepeat, oneShot ? 1 : Infinity);
    next.clampWhenFinished = oneShot;
    next.timeScale = timeScale;
    next.setEffectiveWeight(1);
    next.play();
    if (prev && prev !== next) next.crossFadeFrom(prev, fade, true);
    this.current = state;
    this.returnTo = then;
    return true;
  }

  /** Speeds up the looping clip (run cadence follows run speed). */
  setSpeed(timeScale: number) {
    const a = this.current ? this.actions.get(this.current) : undefined;
    if (a && a.loop === LoopRepeat) a.timeScale = timeScale;
  }

  update(dt: number) {
    this.mixer.update(dt);
  }

  dispose() {
    this.mixer.stopAllAction();
  }
}
