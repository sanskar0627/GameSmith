import {
  AdditiveBlending,
  Color,
  DoubleSide,
  Mesh,
  MeshBasicMaterial,
  RingGeometry,
  type Camera,
  type ColorRepresentation,
  type Object3D,
  type Scene,
  Vector3,
} from "three";

export class InputBuffer {
  private readonly until = new Map<string, number>();
  private now = 0;

  constructor(public window = 0.15) {}

  press(action: string, window = this.window) {
    this.until.set(action, this.now + window);
  }

  has(action: string): boolean {
    return (this.until.get(action) ?? -1) >= this.now;
  }

  consume(action: string): boolean {
    if (!this.has(action)) return false;
    this.until.delete(action);
    return true;
  }

  update(dt: number) {
    this.now += dt;
  }

  clear() {
    this.until.clear();
  }
}

export class Coyote {
  private since = Infinity;

  constructor(public window = 0.1) {}

  update(dt: number, grounded: boolean) {
    this.since = grounded ? 0 : this.since + dt;
  }

  get ready(): boolean {
    return this.since <= this.window;
  }

  use() {
    this.since = Infinity;
  }
}

export class Spring {
  velocity = 0;

  constructor(
    public value = 0,
    public stiffness = 320,
    public damping = 16,
    public rest = 0,
  ) {}

  kick(velocity: number) {
    this.velocity += velocity;
  }

  set(value: number) {
    this.value = value;
    this.velocity = 0;
  }

  update(dt: number): number {
    const steps = Math.max(1, Math.ceil(dt / (1 / 120)));
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      const force = -this.stiffness * (this.value - this.rest) - this.damping * this.velocity;
      this.velocity += force * h;
      this.value += this.velocity * h;
    }
    return this.value;
  }

  get settled(): boolean {
    return Math.abs(this.value - this.rest) < 1e-3 && Math.abs(this.velocity) < 1e-2;
  }
}

export class SquashStretch {
  private readonly spring: Spring;
  private readonly base = new Vector3(1, 1, 1);
  private readonly limit: number;
  stretch = 0;

  constructor(
    private readonly target: Object3D,
    options: { stiffness?: number; damping?: number; limit?: number } = {},
  ) {
    this.spring = new Spring(0, options.stiffness ?? 260, options.damping ?? 13);
    this.limit = options.limit ?? 0.45;
    this.base.copy(target.scale);
  }

  rebase() {
    this.base.copy(this.target.scale);
  }

  squash(amount: number) {
    this.spring.kick(-Math.abs(amount) * 14);
  }

  pop(amount: number) {
    this.spring.kick(Math.abs(amount) * 14);
  }

  reset() {
    this.spring.set(0);
    this.stretch = 0;
    this.target.scale.copy(this.base);
  }

  update(dt: number) {
    const v = Math.max(-this.limit, Math.min(this.limit, this.spring.update(dt) + this.stretch));
    const y = 1 + v;
    const xz = 1 / Math.sqrt(Math.max(0.2, y));
    this.target.scale.set(this.base.x * xz, this.base.y * y, this.base.z * xz);
  }
}

export class HitStop {
  private left = 0;
  private scale = 0;

  trigger(seconds = 0.06, scale = 0.04) {
    if (seconds > this.left) {
      this.left = seconds;
      this.scale = scale;
    }
  }

  get active(): boolean {
    return this.left > 0;
  }

  update(rawDt: number): number {
    if (this.left <= 0) return 1;
    this.left -= rawDt;
    if (this.left > 1e-6) return this.scale;
    this.left = 0;
    return 1;
  }

  clear() {
    this.left = 0;
  }
}

export class Combo {
  count = 0;
  best = 0;
  private timer = 0;

  constructor(
    public window = 1.2,
    private readonly step = 5,
    private readonly maxMultiplier = 8,
  ) {}

  hit(): number {
    this.count = this.timer > 0 ? this.count + 1 : 1;
    this.timer = this.window;
    this.best = Math.max(this.best, this.count);
    return this.count;
  }

  get multiplier(): number {
    return Math.min(this.maxMultiplier, 1 + Math.floor(this.count / this.step));
  }

  get milestone(): boolean {
    return this.count > 1 && this.count % this.step === 0;
  }

  get live(): number {
    return this.window > 0 ? Math.max(0, this.timer / this.window) : 0;
  }

  update(dt: number) {
    if (this.timer <= 0) return;
    this.timer -= dt;
    if (this.timer <= 0) this.count = 0;
  }

  reset() {
    this.count = 0;
    this.timer = 0;
  }
}

type Wave = { mesh: Mesh; material: MeshBasicMaterial; t: number; life: number; radius: number; flat: boolean };

export class Shockwaves {
  private readonly waves: Wave[] = [];
  private readonly geometry = new RingGeometry(0.82, 1, 40);

  constructor(
    private readonly scene: Scene,
    private readonly camera: Camera,
    private readonly color: ColorRepresentation = "#ffffff",
    max = 10,
  ) {
    for (let i = 0; i < max; i++) {
      const material = new MeshBasicMaterial({ color: new Color(color), transparent: true, opacity: 0, blending: AdditiveBlending, depthWrite: false, side: DoubleSide });
      const mesh = new Mesh(this.geometry, material);
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.renderOrder = 3;
      scene.add(mesh);
      this.waves.push({ mesh, material, t: 1, life: 1, radius: 1, flat: false });
    }
  }

  emit(at: { x: number; y: number; z: number }, options: { radius?: number; seconds?: number; color?: ColorRepresentation; flat?: boolean } = {}) {
    const wave = this.waves.reduce((a, b) => (b.t / b.life > a.t / a.life ? b : a));
    wave.t = 0;
    wave.life = options.seconds ?? 0.35;
    wave.radius = options.radius ?? 1.2;
    wave.flat = options.flat ?? false;
    wave.material.color.set(options.color ?? this.color);
    wave.mesh.position.set(at.x, at.y, at.z);
    wave.mesh.visible = true;
  }

  update(dt: number) {
    for (const w of this.waves) {
      if (!w.mesh.visible) continue;
      w.t += dt;
      const k = Math.min(1, w.t / w.life);
      if (k >= 1) {
        w.mesh.visible = false;
        continue;
      }
      const eased = 1 - (1 - k) ** 3;
      w.mesh.scale.setScalar(0.15 + eased * w.radius);
      if (w.flat) w.mesh.rotation.set(-Math.PI / 2, 0, 0);
      else w.mesh.quaternion.copy(this.camera.quaternion);
      w.material.opacity = (1 - k) * 0.9;
    }
  }
}

export function stopwatch(): () => number {
  const start = performance.now();
  return () => Math.round(performance.now() - start);
}
