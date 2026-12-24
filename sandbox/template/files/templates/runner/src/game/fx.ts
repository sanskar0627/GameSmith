import {
  AdditiveBlending,
  BoxGeometry,
  Color,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  PerspectiveCamera,
  Scene,
  Vector3,
} from "three";

import { Bursts } from "../kit";
import { CONFIG } from "./config";
import { THEME } from "./theme";

/**
 * Juice: coin sparkles, landing dust, jetpack exhaust, speed streaks and the
 * camera (follow, look-ahead, FOV kick at speed, bob, shake).
 */
export class Fx {
  private sparks: Bursts;
  private dust: Bursts;
  private jet: Bursts;
  private streaks: InstancedMesh;
  private streakPos: Vector3[] = [];
  private streakMat: MeshBasicMaterial;
  private shakeAmount = 0;
  private bob = 0;
  private camPos = new Vector3();
  private look = new Vector3();
  private m = new Matrix4();
  private tmp = new Vector3();
  fovExtra = 0;

  constructor(
    private scene: Scene,
    private camera: PerspectiveCamera,
  ) {
    this.sparks = new Bursts(scene, new Color(THEME.particles.coin), 300);
    this.dust = new Bursts(scene, new Color(THEME.particles.dust), 200);
    this.jet = new Bursts(scene, new Color(THEME.particles.jet), 300);
    this.streakMat = new MeshBasicMaterial({ color: "#ffffff", transparent: true, opacity: 0, blending: AdditiveBlending, depthWrite: false });
    this.streaks = new InstancedMesh(new BoxGeometry(0.03, 0.03, 3.5), this.streakMat, 40);
    this.streaks.frustumCulled = false;
    this.streaks.visible = false;
    for (let i = 0; i < 40; i++) this.streakPos.push(new Vector3(0, -999, 0));
    scene.add(this.streaks);
    // Park every particle off-screen until it is emitted.
    for (const b of [this.sparks, this.dust, this.jet]) b.update(0);
  }

  coin(at: Vector3) {
    this.sparks.emit(at, 7, 3.2);
  }

  burst(at: Vector3, count = 40) {
    this.sparks.emit(at, count, 7);
  }

  land(at: Vector3, strength: number) {
    this.dust.emit(at, Math.min(24, 6 + strength), 2.5);
  }

  thrust(at: Vector3) {
    this.jet.emit(this.tmp.set(at.x - 0.2, at.y + 0.6, at.z + 0.35), 2, 2.2);
    this.jet.emit(this.tmp.set(at.x + 0.2, at.y + 0.6, at.z + 0.35), 2, 2.2);
  }

  shake(amount: number) {
    this.shakeAmount = Math.max(this.shakeAmount, amount);
  }

  /** Snap the camera behind the player (run start). */
  snap(player: Vector3, aspect: number) {
    this.target(player, aspect, 0);
    this.camPos.copy(this.tmp);
    this.camera.position.copy(this.camPos);
    this.look.set(player.x * 0.6, player.y + CONFIG.camera.lookHeight, player.z - CONFIG.camera.lookAhead);
    this.camera.lookAt(this.look);
  }

  private target(player: Vector3, aspect: number, speedFactor: number) {
    const c = CONFIG.camera;
    // Portrait screens are narrow: back up so all three lanes stay in view.
    const pull = aspect < 1 ? c.portraitPullback * (1 - aspect) * 1.6 : 0;
    this.tmp.set(player.x * 0.55, Math.max(player.y * 0.75, 0) + c.offset.y + pull * 0.45, player.z + c.offset.z + pull + speedFactor * 0.6);
  }

  update(dt: number, player: Vector3, speed: number, aspect: number, running: boolean, jetpack: boolean) {
    const speedFactor = (speed - CONFIG.speed.start) / (CONFIG.speed.max - CONFIG.speed.start);
    this.target(player, aspect, Math.max(0, speedFactor));
    this.camPos.x += (this.tmp.x - this.camPos.x) * Math.min(1, dt * 7);
    this.camPos.y += (this.tmp.y - this.camPos.y) * Math.min(1, dt * 4);
    this.camPos.z = this.tmp.z;
    this.bob += dt * speed * 0.55;
    const bobY = running && !jetpack ? Math.sin(this.bob) * 0.035 : 0;
    this.shakeAmount = Math.max(0, this.shakeAmount - dt * 1.8);
    const s = this.shakeAmount * this.shakeAmount;
    this.camera.position.set(
      this.camPos.x + (Math.random() - 0.5) * s,
      this.camPos.y + bobY + (Math.random() - 0.5) * s,
      this.camPos.z,
    );
    const lookTarget = this.tmp.set(player.x * 0.6, player.y * 0.7 + CONFIG.camera.lookHeight, player.z - CONFIG.camera.lookAhead);
    this.look.lerp(lookTarget, Math.min(1, dt * 8));
    this.look.z = lookTarget.z;
    this.camera.lookAt(this.look);

    // Narrow (portrait) screens get a wider lens so all lanes stay in view.
    const fov = CONFIG.camera.fov + (aspect < 1 ? (1 - aspect) * CONFIG.camera.portraitFov : 0) + Math.max(0, speedFactor) * CONFIG.camera.fovAtMax + (jetpack ? CONFIG.camera.fovJetpack : 0) + this.fovExtra;
    if (Math.abs(this.camera.fov - fov) > 0.01) {
      this.camera.fov += (fov - this.camera.fov) * Math.min(1, dt * 3);
      this.camera.updateProjectionMatrix();
    }
    this.fovExtra = Math.max(0, this.fovExtra - dt * 12);

    // Speed streaks: faint at top speed, strong with the jetpack.
    const streak = running ? Math.max(0, speedFactor - 0.45) * 0.5 + (jetpack ? 0.45 : 0) : 0;
    this.streakMat.opacity += (streak - this.streakMat.opacity) * Math.min(1, dt * 4);
    this.streaks.visible = this.streakMat.opacity > 0.01;
    if (this.streaks.visible) {
      for (let i = 0; i < this.streakPos.length; i++) {
        const p = this.streakPos[i]!;
        if (p.z > player.z + 6 || p.y < -100) {
          const a = Math.random() * Math.PI * 2;
          const r = 2.5 + Math.random() * 5;
          p.set(player.x + Math.cos(a) * r, player.y + 2 + Math.sin(a) * r * 0.6, player.z - 20 - Math.random() * 30);
        }
        p.z += speed * 1.5 * dt;
        this.streaks.setMatrixAt(i, this.m.makeTranslation(p.x, p.y, p.z));
      }
      this.streaks.instanceMatrix.needsUpdate = true;
    }
    this.sparks.update(dt);
    this.dust.update(dt);
    this.jet.update(dt);
  }
}
