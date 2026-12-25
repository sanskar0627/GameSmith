import { Group, Mesh, Vector3, type MeshBasicMaterial, type Scene } from "three";

import { AnimationController, named, procedural, type Character, type Model, type Physics } from "../kit";
import { CONFIG } from "./config";
import { blobShadow } from "./shadow";
import { THEME } from "./theme";

const P = CONFIG.player;

export class Player {
  readonly root = named(new Group(), "hero");
  readonly holder = new Group();
  readonly shadow = blobShadow(1.1);
  character: Character;
  anim: AnimationController | null = null;
  hearts: number = P.hearts;
  invulnerable = 0;
  dead = false;
  onJump?: () => void;
  onLand?: (speed: number) => void;
  private cutDone = false;
  private wasGrounded = true;
  private squash = 0;
  private time = 0;
  private facing = new Vector3(0, 0, 1);
  private airTime = 0;

  constructor(
    scene: Scene,
    private readonly physics: Physics,
    start: Vector3,
  ) {
    this.root.add(this.holder);
    this.root.position.copy(start);
    scene.add(this.root, this.shadow);
    this.character = physics.character(this.root, {
      radius: P.radius,
      height: P.height,
      speed: P.speed,
      acceleration: P.acceleration,
      jumpSpeed: P.jumpSpeed,
      gravity: P.gravity,
      coyoteTime: P.coyoteTime,
      maxSlope: P.maxSlope,
      step: P.step,
      position: { x: start.x, y: start.y, z: start.z },
    });
    this.character.onLand = (speed) => {
      if (speed > 7) {
        this.squash = Math.min(1, speed / 22);
        this.anim?.oneShot("land", { speed: 2.4 });
      }
      this.onLand?.(speed);
    };
  }

  get position() {
    return this.character.position;
  }

  get velocity() {
    return this.character.velocity;
  }

  get grounded() {
    return this.character.grounded;
  }

  setModel(model: Model) {
    while (this.holder.children.length) this.holder.remove(this.holder.children[0]!);
    model.scene.traverse((o) => {
      if ((o as Mesh).isMesh) o.castShadow = true;
    });
    this.holder.add(model.scene);
    const c = THEME.player.clips;
    this.anim = new AnimationController(model.scene, model.animations, {
      states: {
        idle: c.idle,
        walk: c.walk,
        run: c.run,
        jump: { clip: c.jump, loop: false },
        fall: c.fall,
        land: { clip: c.land, loop: false },
        die: { clip: c.die, loop: false },
        cheer: c.cheer,
      },
      fade: 0.15,
    });
    this.locomotion();
  }

  private locomotion() {
    this.anim?.locomotion([
      ["idle", 0],
      ["walk", 2],
      ["run", 6],
    ]);
  }

  respawn(at: Vector3) {
    this.character.teleport(at);
    this.character.velocity.set(0, 0, 0);
    this.dead = false;
    this.holder.visible = true;
    this.holder.rotation.set(0, 0, 0);
    this.cutDone = false;
    this.locomotion();
  }

  hurt(from: Vector3): boolean {
    if (this.invulnerable > 0 || this.dead) return false;
    this.hearts--;
    this.squash = 0.8;
    this.invulnerable = P.invulnerable;
    const away = new Vector3().subVectors(this.position, from).setY(0);
    if (away.lengthSq() < 1e-4) away.set(0, 0, 1);
    away.normalize().multiplyScalar(P.knockback);
    this.character.velocity.set(away.x, 7, away.z);
    return true;
  }

  bounce(speed: number) {
    this.squash = Math.max(this.squash, 0.55);
    this.character.velocity.y = speed;
    this.cutDone = true;
    this.anim?.oneShot("jump", { speed: 1.2 });
  }

  carry(delta: Vector3) {
    if (delta.lengthSq() < 1e-10) return;
    const v = this.character.velocity.clone();
    this.character.teleport({ x: this.position.x + delta.x, y: this.position.y + delta.y, z: this.position.z + delta.z });
    this.character.velocity.copy(v);
  }

  placeShadow() {
    const p = this.position;
    const hit = this.physics.raycast({ x: p.x, y: p.y + 0.3, z: p.z }, { x: 0, y: -1, z: 0 }, 30, this.character.body);
    this.shadow.visible = !!hit && !this.dead;
    if (!hit) return;
    const gap = Math.max(0, p.y - hit.point.y);
    this.shadow.position.set(p.x, hit.point.y + 0.03, p.z);
    this.shadow.scale.setScalar(Math.max(0.35, 1 - gap * 0.08));
    (this.shadow.material as MeshBasicMaterial).opacity = Math.max(0.25, 1 - gap * 0.07);
  }

  cheer() {
    this.anim?.play("cheer", 0.25);
  }

  die() {
    this.dead = true;
    this.anim?.oneShot("die", { speed: 1.2 });
  }

  update(dt: number, moveX: number, moveZ: number, jumpPressed: boolean, jumpHeld: boolean, frozen: boolean) {
    this.time += dt;
    const ch = this.character;
    if (frozen || this.dead) ch.move(0, 0);
    else ch.move(moveX, moveZ);
    if (!frozen && !this.dead && jumpPressed) ch.jump();
    if (ch.velocity.y > 0 && !jumpHeld && !this.cutDone && !ch.grounded) {
      ch.velocity.y *= P.jumpCut;
      this.cutDone = true;
    }
    ch.gravity = ch.velocity.y < 0 ? P.gravity * P.fallGravityBoost : P.gravity;
    if (ch.grounded) {
      this.cutDone = false;
      this.airTime = 0;
    } else this.airTime += dt;
    if (this.wasGrounded && !ch.grounded && ch.velocity.y > 2) {
      this.onJump?.();
      this.anim?.oneShot("jump", { speed: 1.25, then: "fall" });
    }
    if (!ch.grounded && ch.velocity.y < -1 && this.airTime > 0.25 && !this.anim?.busy && this.anim?.current !== "fall") this.anim?.play("fall", 0.2);
    if (ch.grounded && !this.wasGrounded) this.locomotion();
    this.wasGrounded = ch.grounded;

    const hx = ch.velocity.x;
    const hz = ch.velocity.z;
    const speed = Math.hypot(hx, hz);
    if (!this.dead && Math.hypot(moveX, moveZ) > 0.1) this.facing.set(moveX, 0, moveZ);
    if (!this.dead) procedural.face(this.holder, this.facing.x, this.facing.z, dt, 14);
    this.anim?.setSpeed(ch.grounded ? speed : 0);
    this.anim?.update(dt);

    this.squash = Math.max(0, this.squash - dt * 4);
    const stretch = !ch.grounded ? Math.min(0.12, Math.abs(ch.velocity.y) * 0.006) : 0;
    this.holder.scale.set(1 + this.squash * 0.25 - stretch * 0.5, 1 - this.squash * 0.3 + stretch, 1 + this.squash * 0.25 - stretch * 0.5);
    if (this.invulnerable > 0) {
      this.invulnerable -= dt;
      this.holder.visible = Math.floor(this.time * 14) % 2 === 0 || this.invulnerable <= 0;
    }
  }
}
