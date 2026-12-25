import {
  AdditiveBlending,
  CanvasTexture,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  Scene,
  Vector3,
} from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";

import { Coyote, InputBuffer, named, SquashStretch, type Model } from "../kit";
import { Animator } from "./animator";
import { CONFIG, LANE_X } from "./config";
import { THEME } from "./theme";

export function blobShadow(size: number): Mesh {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, "rgba(0,0,0,0.55)");
  grad.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const mesh = new Mesh(new PlaneGeometry(size, size), new MeshBasicMaterial({ map: new CanvasTexture(c), transparent: true, depthWrite: false }));
  mesh.rotation.x = -Math.PI / 2;
  mesh.renderOrder = 1;
  return mesh;
}

export class Player {
  readonly root = named(new Group(), "player");
  readonly position = this.root.position;
  private body = new Group();
  private model: Object3D | null = null;
  animator: Animator | null = null;
  private shadow = blobShadow(1.5);
  private board: Group;

  lane = 1;
  private fromLane = 1;
  private fromX = 0;
  private laneT = 1;
  vy = 0;
  grounded = true;
  rollTimer = 0;
  private rollOnLand = false;
  jetpack = false;
  hasBoard = false;
  dead = false;
  grace = 0;
  prevZ = 0;
  jumps = 0;
  rolls = 0;
  private airTime = 0;
  private coyote = new Coyote(CONFIG.player.coyoteTime);
  readonly buffer = new InputBuffer(CONFIG.player.bufferTime);
  private squash: SquashStretch;
  onLand: ((fallSpeed: number) => void) | null = null;
  onBufferedJump: (() => void) | null = null;

  constructor(scene: Scene) {
    this.root.add(this.body);
    this.squash = new SquashStretch(this.body, { stiffness: 300, damping: 14, limit: 0.35 });
    scene.add(this.root, this.shadow);
    this.board = named(new Group(), "hoverboard");
    const deck = new Mesh(new RoundedBoxGeometry(0.9, 0.12, 1.9, 3, 0.05), new MeshStandardMaterial({ color: THEME.board.color, roughness: 0.35, metalness: 0.2 }));
    const glow = new Mesh(
      new PlaneGeometry(0.9, 1.9),
      new MeshBasicMaterial({ color: THEME.board.glow, transparent: true, opacity: 0.6, blending: AdditiveBlending, depthWrite: false }),
    );
    glow.rotation.x = Math.PI / 2;
    glow.position.y = -0.08;
    this.board.add(deck, glow);
    this.board.position.y = 0.1;
    this.board.visible = false;
    this.root.add(this.board);
  }

  setModel(model: Model) {
    if (this.model) this.body.remove(this.model);
    this.animator?.dispose();
    this.model = model.scene;
    this.model.rotation.y = Math.PI;
    this.body.add(this.model);
    this.animator = new Animator(this.model, model);
    this.animator.play(this.dead ? "death" : "idle", { fade: 0 });
  }

  get height() {
    return this.rollTimer > 0 ? CONFIG.player.rollHeight : CONFIG.player.height;
  }

  get rolling() {
    return this.rollTimer > 0;
  }

  reset(z: number) {
    this.lane = this.fromLane = 1;
    this.fromX = LANE_X[1]!;
    this.laneT = 1;
    this.position.set(LANE_X[1]!, 0, z);
    this.prevZ = z;
    this.vy = 0;
    this.grounded = true;
    this.rollTimer = 0;
    this.rollOnLand = false;
    this.jetpack = false;
    this.dead = false;
    this.grace = 0;
    this.jumps = this.rolls = 0;
    this.setBoard(false);
    this.body.rotation.set(0, 0, 0);
    this.body.scale.setScalar(1);
    this.squash.reset();
    this.buffer.clear();
    this.root.visible = true;
    this.animator?.play("run", { fade: 0.2 });
  }

  setBoard(on: boolean) {
    this.hasBoard = on;
    this.board.visible = on;
  }

  move(dir: -1 | 1): boolean {
    const next = this.lane + dir;
    if (this.dead || next < 0 || next >= LANE_X.length) return false;
    this.fromLane = this.lane;
    this.fromX = this.position.x;
    this.lane = next;
    this.laneT = 0;
    return true;
  }

  bounceBack() {
    const back = this.fromLane;
    this.fromLane = this.lane;
    this.fromX = this.position.x;
    this.lane = back;
    this.laneT = 0;
  }

  jump(): boolean {
    if (this.dead || this.jetpack) return false;
    if (!this.grounded && !(this.coyote.ready && this.vy <= 0)) {
      this.buffer.press("jump");
      return false;
    }
    this.coyote.use();
    this.buffer.consume("jump");
    this.vy = CONFIG.player.jumpVelocity;
    this.grounded = false;
    this.squash.pop(0.32);
    this.rollTimer = 0;
    this.jumps++;
    const air = (2 * CONFIG.player.jumpVelocity) / CONFIG.player.gravity;
    this.animator?.play("jump", { fade: 0.08, timeScale: 1.1 / air });
    return true;
  }

  roll(): boolean {
    if (this.dead || this.jetpack) return false;
    if (!this.grounded) {
      this.vy = Math.min(this.vy, CONFIG.player.slamVelocity);
      this.rollOnLand = true;
      return true;
    }
    this.startRoll();
    return true;
  }

  private startRoll() {
    this.squash.squash(0.25);
    this.rollTimer = CONFIG.player.rollTime;
    this.rolls++;
    if (!this.animator?.play("roll", { fade: 0.06, timeScale: 1.25 })) this.animator?.play("jump", { fade: 0.06, timeScale: 2 });
  }

  die() {
    this.dead = true;
    this.rollTimer = 0;
    if (!this.animator?.play("death", { fade: 0.1 })) this.animator?.play("hit", { fade: 0.1 });
  }

  update(dt: number, speed: number, groundAt: (x: number, z: number) => number) {
    const p = CONFIG.player;
    this.buffer.update(dt);
    this.prevZ = this.position.z;
    if (!this.dead) this.position.z -= speed * dt;

    if (this.laneT < 1) this.laneT = Math.min(1, this.laneT + dt / p.laneSwitchTime);
    const k = 1 - (1 - this.laneT) * (1 - this.laneT);
    const fromX = this.fromX;
    const toX = LANE_X[this.lane]!;
    this.position.x = fromX + (toX - fromX) * k;
    const lean = this.laneT < 1 ? Math.sign(toX - fromX) * (1 - this.laneT) * 0.35 : 0;
    this.body.rotation.z += (-lean - this.body.rotation.z) * Math.min(1, dt * 18);

    const ground = groundAt(this.position.x, this.position.z);
    if (this.jetpack) {
      const target = CONFIG.powerups.jetpackHeight;
      this.position.y += (target - this.position.y) * Math.min(1, dt * 3);
      this.vy = 0;
      this.grounded = false;
    } else {
      const wasGrounded = this.grounded;
      if (!this.grounded || this.position.y > ground + 0.05) {
        this.vy -= p.gravity * dt;
        this.position.y += this.vy * dt;
        this.grounded = false;
        this.airTime += dt;
      }
      if (this.position.y <= ground) {
        const fall = -this.vy;
        this.position.y = ground;
        this.vy = 0;
        if (!wasGrounded || !this.grounded) {
          this.grounded = true;
          if (this.airTime > 0.12) {
            this.squash.squash(Math.min(0.4, 0.12 + fall * 0.012));
            this.onLand?.(fall);
          }
          this.airTime = 0;
          if (this.rollOnLand) {
            this.rollOnLand = false;
            this.startRoll();
          } else if (!this.dead && this.animator?.state !== "run" && this.rollTimer <= 0) {
            this.animator?.play("run", { fade: 0.1 });
          }
          if (this.buffer.has("jump") && !this.dead && this.jump()) this.onBufferedJump?.();
        }
      } else if (this.grounded) {
        this.grounded = false;
      }
    }

    this.coyote.update(dt, this.grounded);
    const fallbackRoll = this.rollTimer > 0 && !this.animator?.has("roll");
    if (!fallbackRoll && !this.dead) {
      this.squash.stretch = this.grounded || this.jetpack ? 0 : Math.max(-0.08, Math.min(0.14, this.vy * 0.012));
      this.squash.update(dt);
    }
    if (this.rollTimer > 0) {
      this.rollTimer -= dt;
      if (!this.animator?.has("roll")) {
        const t = 1 - this.rollTimer / p.rollTime;
        this.body.scale.y = 0.55 + 0.45 * Math.abs(Math.cos(t * Math.PI));
        this.body.rotation.x = -t * Math.PI * 2;
      }
      if (this.rollTimer <= 0) {
        this.body.scale.y = 1;
        this.body.rotation.x = 0;
        if (!this.dead) this.animator?.play("run", { fade: 0.12 });
      }
    }

    if (this.grace > 0) {
      this.grace -= dt;
      this.root.visible = this.grace <= 0 || Math.floor(this.grace * 14) % 2 === 0;
    }

    this.board.position.y = 0.1 + Math.sin(performance.now() / 160) * 0.04;
    this.body.position.y = this.hasBoard ? 0.22 : 0;
    this.animator?.setSpeed((speed / CONFIG.speed.start) * (p.runCycle / 0.62));
    this.animator?.update(dt);

    const height = Math.max(0, this.position.y - ground);
    this.shadow.position.set(this.position.x, ground + 0.03, this.position.z);
    this.shadow.scale.setScalar(Math.max(0.35, 1 - height * 0.08));
    (this.shadow.material as MeshBasicMaterial).opacity = Math.max(0.15, 1 - height * 0.1);
  }

  get worldPosition(): Vector3 {
    return this.position;
  }
}
