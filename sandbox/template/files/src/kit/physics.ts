/**
 * Small, predictable game physics. No engine to fight: axis-aligned boxes,
 * spheres, a platformer character body, a rigid-body World for toys, and a
 * spatial hash for crowds. Works with three's Vector3 (anything with x/y/z).
 */

export type Vec3 = { x: number; y: number; z: number };

/** Axis-aligned box by centre and half size. */
export type AABB = { center: Vec3; half: Vec3 };

export function aabb(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number): AABB {
  return { center: { x: cx, y: cy, z: cz }, half: { x: sx / 2, y: sy / 2, z: sz / 2 } };
}

export function overlapsAABB(a: AABB, b: AABB): boolean {
  return (
    Math.abs(a.center.x - b.center.x) <= a.half.x + b.half.x &&
    Math.abs(a.center.y - b.center.y) <= a.half.y + b.half.y &&
    Math.abs(a.center.z - b.center.z) <= a.half.z + b.half.z
  );
}

export function overlapsSphere(a: Vec3, ra: number, b: Vec3, rb: number): boolean {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return dx * dx + dy * dy + dz * dz <= (ra + rb) * (ra + rb);
}

/** Closest point on a box to p (writes into out). */
export function closestPointOnAABB(box: AABB, p: Vec3, out: Vec3 = { x: 0, y: 0, z: 0 }): Vec3 {
  out.x = Math.max(box.center.x - box.half.x, Math.min(p.x, box.center.x + box.half.x));
  out.y = Math.max(box.center.y - box.half.y, Math.min(p.y, box.center.y + box.half.y));
  out.z = Math.max(box.center.z - box.half.z, Math.min(p.z, box.center.z + box.half.z));
  return out;
}

export function sphereVsAABB(c: Vec3, r: number, box: AABB): boolean {
  const q = closestPointOnAABB(box, c);
  const dx = c.x - q.x;
  const dy = c.y - q.y;
  const dz = c.z - q.z;
  return dx * dx + dy * dy + dz * dz <= r * r;
}

/**
 * Smallest push that moves box `a` out of `b`, along one axis, or null if
 * they don't overlap. Add it to a.center to resolve.
 */
export function penetrationAABB(a: AABB, b: AABB): Vec3 | null {
  const dx = b.center.x - a.center.x;
  const px = a.half.x + b.half.x - Math.abs(dx);
  if (px <= 0) return null;
  const dy = b.center.y - a.center.y;
  const py = a.half.y + b.half.y - Math.abs(dy);
  if (py <= 0) return null;
  const dz = b.center.z - a.center.z;
  const pz = a.half.z + b.half.z - Math.abs(dz);
  if (pz <= 0) return null;
  if (px < py && px < pz) return { x: dx < 0 ? px : -px, y: 0, z: 0 };
  if (py < pz) return { x: 0, y: dy < 0 ? py : -py, z: 0 };
  return { x: 0, y: 0, z: dz < 0 ? pz : -pz };
}

/** Highest box top under (x, z) at or below `fromY`, or null. Ground checks and shadows. */
export function raycastDown(boxes: readonly AABB[], x: number, z: number, fromY: number): { y: number; box: AABB } | null {
  let best: { y: number; box: AABB } | null = null;
  for (const box of boxes) {
    if (Math.abs(x - box.center.x) > box.half.x || Math.abs(z - box.center.z) > box.half.z) continue;
    const top = box.center.y + box.half.y;
    if (top <= fromY + 1e-6 && (!best || top > best.y)) best = { y: top, box };
  }
  return best;
}

/**
 * Character body for platformers: gravity, ground detection, coyote time,
 * jump buffering, variable jump height and collision against static boxes.
 *
 *   body.move(input.stick(), dt)    // horizontal wish direction (x, z)
 *   if (input.pressed("jump")) body.jump();
 *   if (input.released("jump")) body.cutJump();
 *   body.step(dt, level.boxes);
 */
export class PlatformerBody {
  readonly box: AABB;
  velocity: Vec3 = { x: 0, y: 0, z: 0 };
  grounded = false;
  /** Box the body stands on (moving platforms: add its delta to the body). */
  ground: AABB | null = null;
  gravity = -30;
  maxFall = 25;
  speed = 7;
  accel = 60;
  airControl = 0.6;
  jumpSpeed = 12;
  coyoteTime = 0.1;
  bufferTime = 0.12;
  private coyote = 0;
  private buffer = 0;
  /** Fires on the frame the body lands, with the impact speed. */
  onLand: ((speed: number) => void) | null = null;

  constructor(x: number, y: number, z: number, size: Vec3 = { x: 0.8, y: 1.2, z: 0.8 }) {
    this.box = { center: { x, y, z }, half: { x: size.x / 2, y: size.y / 2, z: size.z / 2 } };
  }

  get position(): Vec3 {
    return this.box.center;
  }

  /** Desired horizontal direction: x right, y forward (-z). Length <= 1. */
  move(wish: { x: number; y: number }, dt: number) {
    const control = this.grounded ? 1 : this.airControl;
    const tx = wish.x * this.speed;
    const tz = -wish.y * this.speed;
    const step = this.accel * control * dt;
    this.velocity.x += Math.max(-step, Math.min(step, tx - this.velocity.x));
    this.velocity.z += Math.max(-step, Math.min(step, tz - this.velocity.z));
  }

  jump() {
    this.buffer = this.bufferTime;
  }

  /** Call when jump is released early: shorter hop. */
  cutJump() {
    if (this.velocity.y > 0) this.velocity.y *= 0.45;
  }

  step(dt: number, solids: readonly AABB[]) {
    this.coyote = this.grounded ? this.coyoteTime : Math.max(0, this.coyote - dt);
    this.buffer = Math.max(0, this.buffer - dt);
    if (this.buffer > 0 && this.coyote > 0) {
      this.velocity.y = this.jumpSpeed;
      this.buffer = 0;
      this.coyote = 0;
      this.grounded = false;
    }
    this.velocity.y = Math.max(-this.maxFall, this.velocity.y + this.gravity * dt);

    const wasGrounded = this.grounded;
    const fallSpeed = -this.velocity.y;
    this.grounded = false;
    this.ground = null;
    // Move one axis at a time so walls and floors resolve cleanly.
    for (const axis of ["x", "y", "z"] as const) {
      this.box.center[axis] += this.velocity[axis] * dt;
      for (const solid of solids) {
        const push = penetrationAABB(this.box, solid);
        if (!push || push[axis] === 0) continue;
        this.box.center[axis] += push[axis];
        if (axis === "y" && push.y > 0) {
          this.grounded = true;
          this.ground = solid;
        }
        this.velocity[axis] = 0;
      }
    }
    if (this.grounded && !wasGrounded && fallSpeed > 1) this.onLand?.(fallSpeed);
  }
}

/* --- Rigid bodies for physics toys ------------------------------------------ */

export type Body = {
  shape: "sphere" | "box";
  position: Vec3;
  velocity: Vec3;
  /** Sphere radius. */
  radius: number;
  /** Box half size. */
  half: Vec3;
  /** 0 = static (immovable). */
  mass: number;
  restitution: number;
  friction: number;
  sleeping: boolean;
  /** Anything you want (the mesh, a game id). */
  userData?: unknown;
};

export type Contact = { a: Body; b: Body; normal: Vec3; depth: number; speed: number };

/**
 * Impulse-based World with spheres and axis-aligned boxes (no rotation).
 * Fixed timestep with substeps; resting bodies sleep.
 */
export class World {
  readonly bodies: Body[] = [];
  gravity: Vec3 = { x: 0, y: -20, z: 0 };
  substeps = 4;
  /** Called for impacts faster than 1.5 m/s (play a sound, spawn dust). */
  onContact: ((contact: Contact) => void) | null = null;
  private sleepTimers = new Map<Body, number>();

  add(body: Partial<Body> & { shape: Body["shape"] }): Body {
    const full: Body = {
      position: { x: 0, y: 0, z: 0 },
      velocity: { x: 0, y: 0, z: 0 },
      radius: 0.5,
      half: { x: 0.5, y: 0.5, z: 0.5 },
      mass: 1,
      restitution: 0.3,
      friction: 0.4,
      sleeping: false,
      ...body,
    };
    this.bodies.push(full);
    return full;
  }

  remove(body: Body) {
    const i = this.bodies.indexOf(body);
    if (i >= 0) this.bodies.splice(i, 1);
    this.sleepTimers.delete(body);
  }

  wake(body: Body) {
    body.sleeping = false;
    this.sleepTimers.set(body, 0);
  }

  step(dt: number) {
    const h = dt / this.substeps;
    for (let s = 0; s < this.substeps; s++) {
      for (const b of this.bodies) {
        if (b.mass === 0 || b.sleeping) continue;
        b.velocity.x += this.gravity.x * h;
        b.velocity.y += this.gravity.y * h;
        b.velocity.z += this.gravity.z * h;
        b.position.x += b.velocity.x * h;
        b.position.y += b.velocity.y * h;
        b.position.z += b.velocity.z * h;
      }
      for (let i = 0; i < this.bodies.length; i++) {
        for (let j = i + 1; j < this.bodies.length; j++) {
          const a = this.bodies[i]!;
          const b = this.bodies[j]!;
          if (a.mass === 0 && b.mass === 0) continue;
          if ((a.sleeping || a.mass === 0) && (b.sleeping || b.mass === 0)) continue;
          const c = collide(a, b);
          if (c) this.resolve(c, s === 0);
        }
      }
    }
    for (const b of this.bodies) {
      if (b.mass === 0 || b.sleeping) continue;
      const speed = Math.hypot(b.velocity.x, b.velocity.y, b.velocity.z);
      const t = speed < 0.15 ? (this.sleepTimers.get(b) ?? 0) + dt : 0;
      this.sleepTimers.set(b, t);
      if (t > 0.5) {
        b.sleeping = true;
        b.velocity = { x: 0, y: 0, z: 0 };
      }
    }
  }

  private resolve(c: Contact, report: boolean) {
    const { a, b, normal: n } = c;
    // A moving body hitting a sleeping one wakes it.
    const moving = (x: Body) => x.mass > 0 && !x.sleeping;
    if (a.sleeping && moving(b) && c.speed > 0.5) this.wake(a);
    if (b.sleeping && moving(a) && c.speed > 0.5) this.wake(b);
    const wa = moving(a) ? 1 / a.mass : 0;
    const wb = moving(b) ? 1 / b.mass : 0;
    const inv = wa + wb;
    if (inv === 0) return;
    // Positional correction.
    const corr = Math.max(0, c.depth - 0.005) / inv;
    a.position.x -= n.x * corr * wa;
    a.position.y -= n.y * corr * wa;
    a.position.z -= n.z * corr * wa;
    b.position.x += n.x * corr * wb;
    b.position.y += n.y * corr * wb;
    b.position.z += n.z * corr * wb;
    // Velocity impulse along the normal.
    const rvx = b.velocity.x - a.velocity.x;
    const rvy = b.velocity.y - a.velocity.y;
    const rvz = b.velocity.z - a.velocity.z;
    const vn = rvx * n.x + rvy * n.y + rvz * n.z;
    if (vn > 0) return;
    const e = Math.min(a.restitution, b.restitution);
    const j = (-(1 + (Math.abs(vn) < 1 ? 0 : e)) * vn) / inv;
    a.velocity.x -= n.x * j * wa;
    a.velocity.y -= n.y * j * wa;
    a.velocity.z -= n.z * j * wa;
    b.velocity.x += n.x * j * wb;
    b.velocity.y += n.y * j * wb;
    b.velocity.z += n.z * j * wb;
    // Friction on the tangent.
    const tx = rvx - vn * n.x;
    const ty = rvy - vn * n.y;
    const tz = rvz - vn * n.z;
    const tl = Math.hypot(tx, ty, tz);
    if (tl > 1e-6) {
      const mu = Math.sqrt(a.friction * b.friction);
      const jt = Math.min(tl / inv, mu * j);
      a.velocity.x += (tx / tl) * jt * wa;
      a.velocity.y += (ty / tl) * jt * wa;
      a.velocity.z += (tz / tl) * jt * wa;
      b.velocity.x -= (tx / tl) * jt * wb;
      b.velocity.y -= (ty / tl) * jt * wb;
      b.velocity.z -= (tz / tl) * jt * wb;
    }
    if (report && c.speed > 1.5) this.onContact?.(c);
  }
}

function boxOf(b: Body): AABB {
  return { center: b.position, half: b.shape === "box" ? b.half : { x: b.radius, y: b.radius, z: b.radius } };
}

/** Contact between two bodies; normal points from a to b. */
export function collide(a: Body, b: Body): Contact | null {
  const rel = (n: Vec3) => Math.abs((b.velocity.x - a.velocity.x) * n.x + (b.velocity.y - a.velocity.y) * n.y + (b.velocity.z - a.velocity.z) * n.z);
  if (a.shape === "sphere" && b.shape === "sphere") {
    const dx = b.position.x - a.position.x;
    const dy = b.position.y - a.position.y;
    const dz = b.position.z - a.position.z;
    const d = Math.hypot(dx, dy, dz);
    const depth = a.radius + b.radius - d;
    if (depth <= 0) return null;
    const n = d > 1e-6 ? { x: dx / d, y: dy / d, z: dz / d } : { x: 0, y: 1, z: 0 };
    return { a, b, normal: n, depth, speed: rel(n) };
  }
  if (a.shape === "box" && b.shape === "box") {
    const push = penetrationAABB(boxOf(a), boxOf(b));
    if (!push) return null;
    const depth = Math.abs(push.x + push.y + push.z);
    // push moves a out of b, so the a->b normal is its opposite.
    const n = { x: -Math.sign(push.x), y: -Math.sign(push.y), z: -Math.sign(push.z) };
    return { a, b, normal: n, depth, speed: rel(n) };
  }
  // Sphere vs box.
  const sphere = a.shape === "sphere" ? a : b;
  const box = a.shape === "sphere" ? b : a;
  const q = closestPointOnAABB(boxOf(box), sphere.position);
  let nx = sphere.position.x - q.x;
  let ny = sphere.position.y - q.y;
  let nz = sphere.position.z - q.z;
  let d = Math.hypot(nx, ny, nz);
  let depth: number;
  if (d > 1e-6) {
    depth = sphere.radius - d;
    if (depth <= 0) return null;
    nx /= d;
    ny /= d;
    nz /= d;
  } else {
    // Centre inside the box: push out along the shallowest axis.
    const p = penetrationAABB({ center: sphere.position, half: { x: sphere.radius, y: sphere.radius, z: sphere.radius } }, boxOf(box));
    if (!p) return null;
    d = Math.abs(p.x + p.y + p.z);
    nx = Math.sign(p.x);
    ny = Math.sign(p.y);
    nz = Math.sign(p.z);
    depth = d;
  }
  // n points box -> sphere; contact normal must point a -> b.
  const n = a === box ? { x: nx, y: ny, z: nz } : { x: -nx, y: -ny, z: -nz };
  return { a, b, normal: n, depth, speed: rel(n) };
}

/* --- Spatial hash for many moving things ------------------------------------ */

/** Buckets items by XZ cell so overlap queries cost O(nearby) instead of O(n). */
export class SpatialHash<T> {
  private cells = new Map<string, T[]>();
  constructor(private readonly cellSize = 2) {}

  clear() {
    this.cells.clear();
  }

  private key(x: number, z: number) {
    return `${Math.floor(x / this.cellSize)},${Math.floor(z / this.cellSize)}`;
  }

  insert(item: T, x: number, z: number) {
    const k = this.key(x, z);
    const list = this.cells.get(k);
    if (list) list.push(item);
    else this.cells.set(k, [item]);
  }

  /** Items in cells touching the circle (x, z, radius). Check exact distance yourself. */
  query(x: number, z: number, radius: number, out: T[] = []): T[] {
    out.length = 0;
    const r = Math.ceil(radius / this.cellSize);
    const cx = Math.floor(x / this.cellSize);
    const cz = Math.floor(z / this.cellSize);
    for (let i = cx - r; i <= cx + r; i++) {
      for (let j = cz - r; j <= cz + r; j++) {
        const list = this.cells.get(`${i},${j}`);
        if (list) out.push(...list);
      }
    }
    return out;
  }
}
