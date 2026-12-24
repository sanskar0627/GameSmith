import type { Camera, Object3D } from "three";

type Tween = { t: number; duration: number; step: (k: number) => void; done?: () => void };

const tweens: Tween[] = [];
let shake = 0;
let hitStop = 0;

export const ease = {
  outCubic: (k: number) => 1 - (1 - k) ** 3,
  outBack: (k: number) => 1 + 2.70158 * (k - 1) ** 3 + 1.70158 * (k - 1) ** 2,
  inOutSine: (k: number) => -(Math.cos(Math.PI * k) - 1) / 2,
  outElastic: (k: number) => (k === 0 || k === 1 ? k : Math.pow(2, -10 * k) * Math.sin((k * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1),
  outQuad: (k: number) => 1 - (1 - k) * (1 - k),
};

export const juice = {
  tween(duration: number, step: (k: number) => void, done?: () => void, easing: (k: number) => number = (k) => k) {
    tweens.push({ t: 0, duration, step: (k) => step(easing(k)), done });
  },
  clear() {
    tweens.length = 0;
    shake = 0;
    hitStop = 0;
  },
  squash(object: Object3D, amount = 0.3, duration = 0.25) {
    const base = object.scale.clone();
    juice.tween(duration, (k) => {
      const s = Math.sin(k * Math.PI) * amount * (1 - k);
      object.scale.set(base.x * (1 + s), base.y * (1 - s), base.z * (1 + s));
    }, () => object.scale.copy(base));
  },
  popIn(object: Object3D, duration = 0.35) {
    const target = object.scale.clone();
    object.scale.setScalar(0.001);
    juice.tween(duration, (k) => object.scale.copy(target).multiplyScalar(Math.max(0.001, ease.outBack(k))));
  },
  shake(strength = 0.3) {
    shake = Math.max(shake, strength);
  },
  hitStop(seconds = 0.06) {
    hitStop = Math.max(hitStop, seconds);
  },
  shakeAmount(): number {
    return shake;
  },
  update(dt: number, camera?: Camera): number {
    for (let i = tweens.length - 1; i >= 0; i--) {
      const tw = tweens[i]!;
      tw.t = Math.min(tw.duration, tw.t + dt);
      tw.step(tw.t / tw.duration);
      if (tw.t >= tw.duration) {
        tweens.splice(i, 1);
        tw.done?.();
      }
    }
    if (shake > 0) {
      if (camera) {
        camera.position.x += (Math.random() - 0.5) * shake;
        camera.position.y += (Math.random() - 0.5) * shake;
      }
      shake = Math.max(0, shake - dt * 1.5);
    }
    if (hitStop > 0) {
      hitStop -= dt;
      return 0;
    }
    return dt;
  },
};
