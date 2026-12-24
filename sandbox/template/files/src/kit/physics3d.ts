import { Box3, BufferAttribute, BufferGeometry, LineBasicMaterial, LineSegments, Mesh, Quaternion, Vector3, type Object3D, type Scene } from "three";

import type * as RapierNS from "@dimforge/rapier3d-compat";

import type { Vec3 } from "./physics";

/**
 * Real rigid-body physics (Rapier, WebAssembly inlined, works offline).
 * Loaded on demand: games that never call createPhysics() don't ship it.
 * Use it for stacks, ragdoll-ish props, vehicles, rotating boxes, slopes,
 * trimesh levels and characters on uneven ground. For grid games, runners
 * and simple platformers the light kit physics (World, PlatformerBody) is
 * smaller and plenty.
 *
 *   const physics = await createPhysics({ gravity: { x: 0, y: -20, z: 0 } });
 *   physics.add(groundMesh, { type: "fixed", shape: { box: [20, 0.5, 20] } });
 *   const crate = physics.add(crateMesh, { shape: { fit: "box" }, restitution: 0.2 });
 *   const hero = physics.character(heroMesh, { radius: 0.35, height: 1 });
 *   game.onUpdate((dt) => { hero.move(stick.x, -stick.y); physics.step(dt); });
 *
 * step() runs fixed steps (60 Hz) and interpolates every synced Object3D,
 * so motion is smooth at any frame rate. Synced objects must sit directly
 * in the scene (world transforms).
 */

export type Rapier = Omit<typeof RapierNS, "default">;
export type BodyType = "dynamic" | "kinematic" | "fixed";
type Tuple3 = [number, number, number];

export type ShapeSpec =
  | { box: Tuple3 }
  | { sphere: number }
  | { capsule: [halfHeight: number, radius: number] }
  | { cylinder: [halfHeight: number, radius: number] }
  /** Triangle mesh from a geometry or mesh (world scale applied). Best for fixed level geometry. */
  | { mesh: BufferGeometry | Mesh }
  /** Convex hull of a geometry or mesh's vertices (dynamic rocks, barrels). */
  | { hull: BufferGeometry | Mesh }
  /** heights[(rows + 1) * col + row], size = [width x, height scale y, depth z], centred on the body. */
  | { heightfield: { heights: Float32Array; rows: number; cols: number; size: Tuple3 } }
  /** Fits the synced object's bounding box (world scale). */
  | { fit: "box" | "sphere" | "capsule" };

export type BodyOptions = {
  type?: BodyType;
  shape: ShapeSpec | ShapeSpec[];
  /** Defaults to the object's position and rotation. */
  position?: Vec3;
  rotation?: Quaternion;
  /** Local offset of the shape(s) from the body origin. */
  offset?: Vec3;
  density?: number;
  friction?: number;
  restitution?: number;
  /** Triggers: report collisions but don't push. */
  sensor?: boolean;
  /** Continuous collision detection for fast small things (bullets, balls). */
  ccd?: boolean;
  linearDamping?: number;
  angularDamping?: number;
  /** Keep upright (players, enemies that slide around). */
  lockRotations?: boolean;
  gravityScale?: number;
  velocity?: Vec3;
  userData?: unknown;
  /** Called on collision start (started = true) and end with the other body. */
  onCollide?: (other: PhysicsBody, started: boolean) => void;
};

export type PhysicsBody = {
  rigidBody: RapierNS.RigidBody;
  colliders: RapierNS.Collider[];
  object: Object3D | null;
  type: BodyType;
  userData: unknown;
  onCollide?: (other: PhysicsBody, started: boolean) => void;
  /** Kinematic bodies: target pose for the next step (moving platforms, doors). */
  moveTo(position: Vec3, rotation?: Quaternion): void;
  /** Instantly place the body (and object), clearing velocity. */
  teleport(position: Vec3, rotation?: Quaternion): void;
  impulse(impulse: Vec3): void;
  velocity(out?: Vector3): Vector3;
  setVelocity(v: Vec3): void;
};

export type RayHit = { body: PhysicsBody; point: Vector3; normal: Vector3; distance: number };

export type JointOptions =
  | { type: "fixed"; anchorA?: Vec3; anchorB?: Vec3 }
  | { type: "ball"; anchorA?: Vec3; anchorB?: Vec3 }
  | { type: "hinge"; anchorA?: Vec3; anchorB?: Vec3; axis: Vec3; limits?: [number, number]; motor?: { velocity: number; factor?: number } }
  | { type: "slider"; anchorA?: Vec3; anchorB?: Vec3; axis: Vec3; limits?: [number, number] }
  | { type: "spring"; anchorA?: Vec3; anchorB?: Vec3; length: number; stiffness: number; damping: number }
  | { type: "rope"; anchorA?: Vec3; anchorB?: Vec3; length: number };

export type CharacterOptions = {
  /** Capsule radius (default 0.35). */
  radius?: number;
  /** Height of the straight part of the capsule (default 1); total height = height + 2 * radius. */
  height?: number;
  position?: Vec3;
  /** Metres per second at full input (default 6). */
  speed?: number;
  /** Units per second squared, negative (default -28). */
  gravity?: number;
  jumpSpeed?: number;
  /** Steepest climbable slope in degrees (default 50). */
  maxSlope?: number;
  /** Highest step it walks up (default 0.35). */
  step?: number;
  /** Ground snapping distance when walking down slopes and stairs (default 0.3). */
  snap?: number;
  /** Seconds after leaving ground that jump still works, and jump-press buffering (default 0.1). */
  coyoteTime?: number;
  /** Push dynamic bodies it walks into (default true). */
  pushBodies?: boolean;
  /** How quickly velocity reaches the input (per second, default 14; 0 = instant). */
  acceleration?: number;
};

export type Character = {
  body: PhysicsBody;
  position: Vector3;
  velocity: Vector3;
  grounded: boolean;
  speed: number;
  gravity: number;
  jumpSpeed: number;
  /** Desired horizontal direction this frame (world x, z; length <= 1). Call every frame. */
  move(x: number, z: number): void;
  jump(): void;
  /** Called on landing with the downward speed. */
  onLand?: (speed: number) => void;
  teleport(position: Vec3): void;
};

export type Physics = {
  RAPIER: Rapier;
  world: RapierNS.World;
  /** Fixed step rate (default 60). */
  hz: number;
  bodies: Set<PhysicsBody>;
  add(object: Object3D | null, options: BodyOptions): PhysicsBody;
  remove(body: PhysicsBody): void;
  character(object: Object3D | null, options?: CharacterOptions): Character;
  joint(a: PhysicsBody, b: PhysicsBody, options: JointOptions): RapierNS.ImpulseJoint;
  /** Advances by frame dt with fixed steps; syncs and interpolates objects. */
  step(dt: number): void;
  raycast(origin: Vec3, direction: Vec3, maxDistance?: number, exclude?: PhysicsBody): RayHit | null;
  /** Sweeps a shape from `from` along `direction` up to maxDistance. */
  shapeCast(shape: ShapeSpec, from: Vec3, direction: Vec3, maxDistance: number, exclude?: PhysicsBody): RayHit | null;
  /** Bodies overlapping a shape placed at `position`. */
  overlaps(shape: ShapeSpec, position: Vec3): PhysicsBody[];
  /** Any collision between two bodies. */
  onCollision?: (a: PhysicsBody, b: PhysicsBody, started: boolean) => void;
  /** Draw collider wireframes (true) or hide them. */
  debug(scene: Scene, on?: boolean): void;
  dispose(): void;
};

let loading: Promise<Rapier> | null = null;

/** Loads Rapier once (its own 4.3 MB chunk, about 1.7 MB gzipped; bundled, no network). */
export function loadRapier(): Promise<Rapier> {
  loading ??= import("@dimforge/rapier3d-compat").then(async (mod) => {
    const R: Rapier = mod.default ?? mod;
    await R.init();
    return R;
  });
  return loading;
}

const v3 = (v: Vec3 | undefined, fallback: Vec3 = { x: 0, y: 0, z: 0 }) => ({ x: v?.x ?? fallback.x, y: v?.y ?? fallback.y, z: v?.z ?? fallback.z });

function geometryArrays(source: BufferGeometry | Mesh): { vertices: Float32Array; indices: Uint32Array } {
  const mesh = source instanceof Mesh ? source : null;
  const geometry = mesh ? (mesh.geometry as BufferGeometry) : (source as BufferGeometry);
  const pos = geometry.getAttribute("position");
  const scale = new Vector3(1, 1, 1);
  if (mesh) mesh.getWorldScale(scale);
  const vertices = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    vertices[i * 3] = pos.getX(i) * scale.x;
    vertices[i * 3 + 1] = pos.getY(i) * scale.y;
    vertices[i * 3 + 2] = pos.getZ(i) * scale.z;
  }
  const index = geometry.getIndex();
  let indices: Uint32Array;
  if (index) indices = Uint32Array.from(index.array as ArrayLike<number>);
  else {
    indices = new Uint32Array(pos.count);
    for (let i = 0; i < pos.count; i++) indices[i] = i;
  }
  return { vertices, indices };
}

export async function createPhysics(options: { gravity?: Vec3; hz?: number } = {}): Promise<Physics> {
  const R = await loadRapier();
  const world = new R.World(v3(options.gravity, { x: 0, y: -20, z: 0 }));
  const events = new R.EventQueue(true);
  const byCollider = new Map<number, PhysicsBody>();
  const bodies = new Set<PhysicsBody>();
  const characters = new Set<CharacterImpl>();
  // Interpolation state for synced, moving bodies.
  type Synced = { body: PhysicsBody; rotate: boolean; prevP: Vector3; prevQ: Quaternion; curP: Vector3; curQ: Quaternion };
  const synced = new Map<PhysicsBody, Synced>();
  let acc = 0;
  // Scene queries (rays, the character controller) only see colliders after a
  // step; a zero-length step refreshes them without moving anything.
  let stale = true;
  const refresh = () => {
    if (!stale) return;
    const h = world.timestep;
    world.timestep = 0;
    world.step();
    world.timestep = h;
    stale = false;
  };
  let debugLines: LineSegments | null = null;
  const tmpBox = new Box3();
  const tmpSize = new Vector3();

  const shapeDesc = (spec: ShapeSpec, object: Object3D | null): RapierNS.ColliderDesc => {
    if ("box" in spec) return R.ColliderDesc.cuboid(...spec.box);
    if ("sphere" in spec) return R.ColliderDesc.ball(spec.sphere);
    if ("capsule" in spec) return R.ColliderDesc.capsule(...spec.capsule);
    if ("cylinder" in spec) return R.ColliderDesc.cylinder(...spec.cylinder);
    if ("mesh" in spec) {
      const { vertices, indices } = geometryArrays(spec.mesh);
      return R.ColliderDesc.trimesh(vertices, indices);
    }
    if ("hull" in spec) {
      const { vertices } = geometryArrays(spec.hull);
      const desc = R.ColliderDesc.convexHull(vertices);
      if (!desc) throw new Error("physics: convex hull failed (flat or empty geometry)");
      return desc;
    }
    if ("heightfield" in spec) {
      const h = spec.heightfield;
      return R.ColliderDesc.heightfield(h.rows, h.cols, h.heights, { x: h.size[0], y: h.size[1], z: h.size[2] });
    }
    if (!object) throw new Error("physics: { fit } needs an object");
    // Fit the object's world-space bounds, measured with no rotation.
    const saved = object.quaternion.clone();
    object.quaternion.identity();
    object.updateMatrixWorld(true);
    tmpBox.setFromObject(object).getSize(tmpSize);
    object.quaternion.copy(saved);
    object.updateMatrixWorld(true);
    const h = tmpSize.multiplyScalar(0.5);
    if (spec.fit === "sphere") return R.ColliderDesc.ball(Math.max(h.x, h.y, h.z));
    if (spec.fit === "capsule") {
      const radius = Math.max(h.x, h.z);
      return R.ColliderDesc.capsule(Math.max(0.01, h.y - radius), radius);
    }
    return R.ColliderDesc.cuboid(Math.max(h.x, 0.01), Math.max(h.y, 0.01), Math.max(h.z, 0.01));
  };

  const fitOffset = (spec: ShapeSpec, object: Object3D | null): Vec3 | null => {
    if (!("fit" in spec) || !object) return null;
    const center = new Box3().setFromObject(object).getCenter(new Vector3());
    return center.sub(object.position);
  };

  const physics: Physics = {
    RAPIER: R,
    world,
    hz: options.hz ?? 60,
    bodies,
    add(object, opts) {
      const type = opts.type ?? "dynamic";
      const desc = type === "fixed" ? R.RigidBodyDesc.fixed() : type === "kinematic" ? R.RigidBodyDesc.kinematicPositionBased() : R.RigidBodyDesc.dynamic();
      const p = v3(opts.position ?? object?.position);
      desc.setTranslation(p.x, p.y, p.z);
      const q = opts.rotation ?? object?.quaternion;
      if (q) desc.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w });
      if (opts.ccd) desc.setCcdEnabled(true);
      if (opts.linearDamping !== undefined) desc.setLinearDamping(opts.linearDamping);
      if (opts.angularDamping !== undefined) desc.setAngularDamping(opts.angularDamping);
      if (opts.lockRotations) desc.enabledRotations(false, false, false);
      if (opts.gravityScale !== undefined) desc.setGravityScale(opts.gravityScale);
      if (opts.velocity) desc.setLinvel(opts.velocity.x, opts.velocity.y, opts.velocity.z);
      const rigidBody = world.createRigidBody(desc);
      const colliders: RapierNS.Collider[] = [];
      const body: PhysicsBody = {
        rigidBody,
        colliders,
        object,
        type,
        userData: opts.userData,
        onCollide: opts.onCollide,
        moveTo(position, rotation) {
          rigidBody.setNextKinematicTranslation(v3(position));
          if (rotation) rigidBody.setNextKinematicRotation(rotation);
        },
        teleport(position, rotation) {
          rigidBody.setTranslation(v3(position), true);
          if (rotation) rigidBody.setRotation(rotation, true);
          rigidBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
          rigidBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
          const s = synced.get(body);
          if (s) {
            s.prevP.copy(rigidBody.translation() as Vector3);
            s.curP.copy(s.prevP);
            s.prevQ.copy(rigidBody.rotation() as Quaternion);
            s.curQ.copy(s.prevQ);
          }
        },
        impulse(i) {
          rigidBody.applyImpulse(v3(i), true);
        },
        velocity(out = new Vector3()) {
          const v = rigidBody.linvel();
          return out.set(v.x, v.y, v.z);
        },
        setVelocity(v) {
          rigidBody.setLinvel(v3(v), true);
        },
      };
      const specs = Array.isArray(opts.shape) ? opts.shape : [opts.shape];
      for (const spec of specs) {
        const cd = shapeDesc(spec, object);
        const off = fitOffset(spec, object) ?? opts.offset;
        if (off) cd.setTranslation(off.x, off.y, off.z);
        if (opts.density !== undefined) cd.setDensity(opts.density);
        cd.setFriction(opts.friction ?? 0.6);
        cd.setRestitution(opts.restitution ?? 0);
        if (opts.sensor) cd.setSensor(true);
        if (type !== "fixed" || opts.sensor || opts.onCollide) cd.setActiveEvents(R.ActiveEvents.COLLISION_EVENTS);
        // Kinematic and fixed bodies still report hits with each other (triggers on platforms).
        cd.setActiveCollisionTypes(R.ActiveCollisionTypes.DEFAULT | R.ActiveCollisionTypes.KINEMATIC_FIXED | R.ActiveCollisionTypes.KINEMATIC_KINEMATIC);
        const collider = world.createCollider(cd, rigidBody);
        colliders.push(collider);
        byCollider.set(collider.handle, body);
      }
      bodies.add(body);
      stale = true;
      if (object && type !== "fixed") {
        const t = rigidBody.translation();
        const r = rigidBody.rotation();
        const p0 = new Vector3(t.x, t.y, t.z);
        const q0 = new Quaternion(r.x, r.y, r.z, r.w);
        synced.set(body, { body, rotate: !opts.lockRotations, prevP: p0.clone(), prevQ: q0.clone(), curP: p0, curQ: q0 });
      }
      return body;
    },
    remove(body) {
      if (!bodies.has(body)) return;
      for (const c of body.colliders) byCollider.delete(c.handle);
      world.removeRigidBody(body.rigidBody);
      bodies.delete(body);
      synced.delete(body);
      for (const ch of characters) if (ch.body === body) ch.dispose();
    },
    character(object, opts = {}) {
      const ch = new CharacterImpl(physics, object, opts);
      characters.add(ch);
      ch.dispose = () => {
        world.removeCharacterController(ch.controller);
        characters.delete(ch);
      };
      return ch;
    },
    joint(a, b, o) {
      const A = v3(o.anchorA);
      const B = v3(o.anchorB);
      let data: RapierNS.JointData;
      switch (o.type) {
        case "fixed":
          data = R.JointData.fixed(A, { x: 0, y: 0, z: 0, w: 1 }, B, { x: 0, y: 0, z: 0, w: 1 });
          break;
        case "ball":
          data = R.JointData.spherical(A, B);
          break;
        case "hinge":
          data = R.JointData.revolute(A, B, v3(o.axis));
          if (o.limits) {
            data.limitsEnabled = true;
            data.limits = o.limits;
          }
          break;
        case "slider":
          data = R.JointData.prismatic(A, B, v3(o.axis));
          if (o.limits) {
            data.limitsEnabled = true;
            data.limits = o.limits;
          }
          break;
        case "spring":
          data = R.JointData.spring(o.length, o.stiffness, o.damping, A, B);
          break;
        case "rope":
          data = R.JointData.rope(o.length, A, B);
          break;
      }
      const joint = world.createImpulseJoint(data, a.rigidBody, b.rigidBody, true);
      if (o.type === "hinge" && o.motor) (joint as RapierNS.RevoluteImpulseJoint).configureMotorVelocity(o.motor.velocity, o.motor.factor ?? 1);
      return joint;
    },
    step(dt) {
      const h = 1 / physics.hz;
      world.timestep = h;
      refresh();
      acc = Math.min(acc + dt, h * 5);
      while (acc >= h) {
        for (const s of synced.values()) {
          s.prevP.copy(s.curP);
          s.prevQ.copy(s.curQ);
        }
        for (const ch of characters) ch.fixedUpdate(h);
        world.step(events);
        events.drainCollisionEvents((h1, h2, started) => {
          const a = byCollider.get(h1);
          const b = byCollider.get(h2);
          if (!a || !b) return;
          a.onCollide?.(b, started);
          b.onCollide?.(a, started);
          physics.onCollision?.(a, b, started);
        });
        for (const s of synced.values()) {
          const t = s.body.rigidBody.translation();
          const r = s.body.rigidBody.rotation();
          s.curP.set(t.x, t.y, t.z);
          s.curQ.set(r.x, r.y, r.z, r.w);
        }
        for (const ch of characters) ch.afterStep();
        acc -= h;
      }
      const alpha = acc / h;
      for (const s of synced.values()) {
        const o = s.body.object!;
        o.position.lerpVectors(s.prevP, s.curP, alpha);
        if (s.rotate) o.quaternion.slerpQuaternions(s.prevQ, s.curQ, alpha);
      }
      for (const ch of characters) ch.sync(alpha);
      if (debugLines) {
        const { vertices } = world.debugRender();
        const g = debugLines.geometry;
        g.setAttribute("position", new BufferAttribute(vertices, 3));
        g.computeBoundingSphere();
      }
    },
    raycast(origin, direction, maxDistance = 100, exclude) {
      refresh();
      const d = new Vector3(direction.x, direction.y, direction.z).normalize();
      const ray = new R.Ray(v3(origin), d);
      const hit = world.castRayAndGetNormal(ray, maxDistance, true, undefined, undefined, undefined, exclude?.rigidBody);
      if (!hit) return null;
      const body = byCollider.get(hit.collider.handle);
      if (!body) return null;
      const point = new Vector3(origin.x, origin.y, origin.z).addScaledVector(d, hit.timeOfImpact);
      return { body, point, normal: new Vector3(hit.normal.x, hit.normal.y, hit.normal.z), distance: hit.timeOfImpact };
    },
    shapeCast(spec, from, direction, maxDistance, exclude) {
      refresh();
      const shape = shapeDesc(spec, null).shape;
      const d = new Vector3(direction.x, direction.y, direction.z).normalize();
      const hit = world.castShape(v3(from), { x: 0, y: 0, z: 0, w: 1 }, d, shape, 0, maxDistance, true, undefined, undefined, undefined, exclude?.rigidBody);
      if (!hit) return null;
      const body = byCollider.get(hit.collider.handle);
      if (!body) return null;
      const n = hit.normal2;
      return { body, point: new Vector3(hit.witness2.x, hit.witness2.y, hit.witness2.z), normal: new Vector3(n.x, n.y, n.z), distance: hit.time_of_impact };
    },
    overlaps(spec, position) {
      refresh();
      const shape = shapeDesc(spec, null).shape;
      const out: PhysicsBody[] = [];
      world.intersectionsWithShape(v3(position), { x: 0, y: 0, z: 0, w: 1 }, shape, (c) => {
        const b = byCollider.get(c.handle);
        if (b && !out.includes(b)) out.push(b);
        return true;
      });
      return out;
    },
    debug(scene, on = true) {
      if (on && !debugLines) {
        debugLines = new LineSegments(new BufferGeometry(), new LineBasicMaterial({ color: 0x00ff88, transparent: true, opacity: 0.7, depthTest: false }));
        debugLines.renderOrder = 999;
        debugLines.frustumCulled = false;
        scene.add(debugLines);
      } else if (!on && debugLines) {
        debugLines.removeFromParent();
        debugLines.geometry.dispose();
        debugLines = null;
      }
    },
    dispose() {
      physics.debug(debugLines?.parent as Scene, false);
      events.free();
      world.free();
      bodies.clear();
      synced.clear();
      characters.clear();
    },
  };
  return physics;
}

const SKIN = 0.02;

class CharacterImpl implements Character {
  body: PhysicsBody;
  controller: RapierNS.KinematicCharacterController;
  position = new Vector3();
  velocity = new Vector3();
  grounded = false;
  speed: number;
  gravity: number;
  jumpSpeed: number;
  onLand?: (speed: number) => void;
  dispose = () => {};
  private readonly wish = new Vector3();
  private readonly prev = new Vector3();
  private readonly cur = new Vector3();
  private readonly halfTotal: number;
  private readonly radius: number;
  private readonly coyote: number;
  private readonly accel: number;
  private sinceGround = 0;
  private jumpBuffer = 0;

  constructor(
    private readonly physics: Physics,
    private readonly object: Object3D | null,
    o: CharacterOptions,
  ) {
    const radius = o.radius ?? 0.35;
    const half = (o.height ?? 1) / 2;
    this.halfTotal = half + radius;
    this.speed = o.speed ?? 6;
    this.gravity = o.gravity ?? -28;
    this.jumpSpeed = o.jumpSpeed ?? 10;
    this.coyote = o.coyoteTime ?? 0.1;
    this.accel = o.acceleration ?? 14;
    const start = o.position ?? object?.position ?? { x: 0, y: 2, z: 0 };
    // The body origin is the capsule centre; the object origin is at the feet.
    this.radius = radius;
    this.body = physics.add(null, { type: "kinematic", shape: { capsule: [half, radius] }, position: { x: start.x, y: start.y + this.halfTotal + SKIN, z: start.z }, friction: 0 });
    this.body.object = object;
    this.controller = physics.world.createCharacterController(SKIN);
    this.controller.setUp({ x: 0, y: 1, z: 0 });
    this.controller.setMaxSlopeClimbAngle(((o.maxSlope ?? 50) * Math.PI) / 180);
    this.controller.setMinSlopeSlideAngle((((o.maxSlope ?? 50) + 5) * Math.PI) / 180);
    this.controller.enableAutostep(o.step ?? 0.35, radius * 0.6, false);
    this.controller.enableSnapToGround(o.snap ?? 0.3);
    this.controller.setApplyImpulsesToDynamicBodies(o.pushBodies ?? true);
    this.controller.setSlideEnabled(true);
    this.cur.set(start.x, start.y, start.z);
    this.prev.copy(this.cur);
    this.position.copy(this.cur);
  }

  move(x: number, z: number) {
    const len = Math.hypot(x, z);
    this.wish.set(x, 0, z);
    if (len > 1) this.wish.divideScalar(len);
  }

  jump() {
    this.jumpBuffer = this.coyote;
  }

  teleport(p: Vec3) {
    this.body.teleport({ x: p.x, y: p.y + this.halfTotal + SKIN, z: p.z });
    this.cur.set(p.x, p.y, p.z);
    this.prev.copy(this.cur);
    this.velocity.set(0, 0, 0);
  }

  fixedUpdate(h: number) {
    const k = this.accel > 0 ? 1 - Math.exp(-this.accel * h) : 1;
    this.velocity.x += (this.wish.x * this.speed - this.velocity.x) * k;
    this.velocity.z += (this.wish.z * this.speed - this.velocity.z) * k;
    this.sinceGround = this.grounded ? 0 : this.sinceGround + h;
    if (this.jumpBuffer > 0) {
      this.jumpBuffer -= h;
      if (this.sinceGround <= this.coyote) {
        this.velocity.y = this.jumpSpeed;
        this.jumpBuffer = 0;
        this.sinceGround = this.coyote + 1;
        this.grounded = false;
      }
    }
    this.velocity.y += this.gravity * h;
    const collider = this.body.colliders[0]!;
    this.controller.computeColliderMovement(collider, { x: this.velocity.x * h, y: this.velocity.y * h, z: this.velocity.z * h });
    const m = this.controller.computedMovement();
    const t = this.body.rigidBody.translation();
    let lift = 0;
    if (this.grounded && this.velocity.y <= 0) {
      // Rapier's controller does not push itself out once it is inside the
      // skin (spawned on the floor, a platform rose into it): lift it out.
      const foot = this.halfTotal - this.radius; // hemisphere centre below the body origin
      const below = this.physics.shapeCast({ sphere: this.radius * 0.9 }, { x: t.x, y: t.y - foot, z: t.z }, { x: 0, y: -1, z: 0 }, this.radius, this.body);
      if (below) {
        const gap = below.distance - this.radius * 0.1;
        if (gap < SKIN * 0.5) lift = SKIN - gap;
      }
    }
    this.body.rigidBody.setNextKinematicTranslation({ x: t.x + m.x, y: t.y + Math.max(m.y, m.y + lift), z: t.z + m.z });
    const wasGrounded = this.grounded;
    this.grounded = this.controller.computedGrounded();
    if (this.grounded && this.velocity.y < 0) {
      if (!wasGrounded) this.onLand?.(-this.velocity.y);
      this.velocity.y = 0;
    } else if (m.y < this.velocity.y * h - 1e-4 && this.velocity.y > 0) {
      this.velocity.y = 0; // bumped a ceiling
    }
  }

  afterStep() {
    const t = this.body.rigidBody.translation();
    this.prev.copy(this.cur);
    this.cur.set(t.x, t.y - this.halfTotal - SKIN, t.z);
  }

  sync(alpha: number) {
    this.position.lerpVectors(this.prev, this.cur, alpha);
    this.object?.position.copy(this.position);
  }
}
