import {
  AnimationClip,
  Bone,
  BoxGeometry,
  BufferAttribute,
  CapsuleGeometry,
  Color,
  Euler,
  Float32BufferAttribute,
  MeshStandardMaterial,
  Quaternion,
  QuaternionKeyframeTrack,
  Skeleton,
  SkinnedMesh,
  SphereGeometry,
  Uint16BufferAttribute,
  Vector3,
  VectorKeyframeTrack,
  type BufferGeometry,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/**
 * A procedural skinned humanoid with idle/walk/run/jump/wave clips, so the
 * animation showcase runs without any asset files (the clips stand in for a
 * GLB's animations).
 */

type BoneName = "hips" | "spine" | "chest" | "head" | "armL" | "foreL" | "armR" | "foreR" | "thighL" | "shinL" | "thighR" | "shinR";
const ORDER: BoneName[] = ["hips", "spine", "chest", "head", "armL", "foreL", "armR", "foreR", "thighL", "shinL", "thighR", "shinR"];

export function makeMannequin(colors: { shirt: string; pants: string; skin: string; shoes: string }) {
  const bones = new Map<BoneName, Bone>();
  const bone = (name: BoneName, parent: Bone | null, x: number, y: number, z: number) => {
    const b = new Bone();
    b.name = name;
    b.position.set(x, y, z);
    parent?.add(b);
    bones.set(name, b);
    return b;
  };
  const hips = bone("hips", null, 0, 0.95, 0);
  const spine = bone("spine", hips, 0, 0.12, 0);
  const chest = bone("chest", spine, 0, 0.2, 0);
  bone("head", chest, 0, 0.3, 0);
  const armL = bone("armL", chest, 0.24, 0.2, 0);
  bone("foreL", armL, 0, -0.3, 0);
  const armR = bone("armR", chest, -0.24, 0.2, 0);
  bone("foreR", armR, 0, -0.3, 0);
  const thighL = bone("thighL", hips, 0.11, -0.05, 0);
  bone("shinL", thighL, 0, -0.42, 0);
  const thighR = bone("thighR", hips, -0.11, -0.05, 0);
  bone("shinR", thighR, 0, -0.42, 0);
  hips.updateMatrixWorld(true);

  // Each part is rigidly bound to one bone; geometry is placed in model space.
  const parts: BufferGeometry[] = [];
  const part = (geo: BufferGeometry, on: BoneName, offset: Vector3, color: string, rot?: Euler) => {
    if (rot) geo.applyQuaternion(new Quaternion().setFromEuler(rot));
    const world = bones.get(on)!.getWorldPosition(new Vector3()).add(offset);
    geo.translate(world.x, world.y, world.z);
    const n = geo.getAttribute("position").count;
    const idx = ORDER.indexOf(on);
    geo.setAttribute("skinIndex", new Uint16BufferAttribute(new Uint16Array(n * 4).map((_, i) => (i % 4 === 0 ? idx : 0)), 4));
    geo.setAttribute("skinWeight", new Float32BufferAttribute(new Float32Array(n * 4).map((_, i) => (i % 4 === 0 ? 1 : 0)), 4));
    const c = new Color(color);
    const cols = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) cols.set([c.r, c.g, c.b], i * 3);
    geo.setAttribute("color", new BufferAttribute(cols, 3));
    parts.push(geo.toNonIndexed());
  };
  part(new BoxGeometry(0.34, 0.2, 0.2), "hips", new Vector3(0, 0, 0), colors.pants);
  part(new CapsuleGeometry(0.17, 0.12, 4, 12), "spine", new Vector3(0, 0.08, 0), colors.shirt);
  part(new CapsuleGeometry(0.2, 0.16, 4, 14), "chest", new Vector3(0, 0.1, 0), colors.shirt);
  part(new SphereGeometry(0.15, 20, 14), "head", new Vector3(0, 0.12, 0), colors.skin);
  part(new BoxGeometry(0.2, 0.07, 0.1), "head", new Vector3(0, 0.15, 0.1), "#1c2233");
  for (const side of ["L", "R"] as const) {
    part(new CapsuleGeometry(0.065, 0.2, 4, 10), `arm${side}`, new Vector3(0, -0.14, 0), colors.shirt);
    part(new CapsuleGeometry(0.055, 0.2, 4, 10), `fore${side}`, new Vector3(0, -0.13, 0), colors.skin);
    part(new CapsuleGeometry(0.085, 0.28, 4, 10), `thigh${side}`, new Vector3(0, -0.2, 0), colors.pants);
    part(new CapsuleGeometry(0.07, 0.28, 4, 10), `shin${side}`, new Vector3(0, -0.2, 0), colors.pants);
    part(new BoxGeometry(0.12, 0.08, 0.24), `shin${side}`, new Vector3(0, -0.42, 0.05), colors.shoes);
  }
  const geometry = mergeGeometries(parts.map((g) => {
    for (const name of Object.keys(g.attributes)) if (!["position", "normal", "skinIndex", "skinWeight", "color"].includes(name)) g.deleteAttribute(name);
    return g;
  }))!;
  const mesh = new SkinnedMesh(geometry, new MeshStandardMaterial({ vertexColors: true, roughness: 0.55 }));
  mesh.castShadow = true;
  mesh.add(hips);
  mesh.bind(new Skeleton(ORDER.map((n) => bones.get(n)!)));
  mesh.frustumCulled = false;
  return { mesh, clips: makeClips() };
}

const qx = (a: number) => new Quaternion().setFromEuler(new Euler(a, 0, 0));
const qz = (a: number) => new Quaternion().setFromEuler(new Euler(0, 0, a));
const qxz = (x: number, z: number) => new Quaternion().setFromEuler(new Euler(x, 0, z));

function rot(bone: BoneName, times: number[], qs: Quaternion[]) {
  return new QuaternionKeyframeTrack(`${bone}.quaternion`, times, qs.flatMap((q) => [q.x, q.y, q.z, q.w]));
}

/** Gait cycle: legs swing by `swing`, knees bend, arms counter-swing, hips bob. */
function gait(name: string, seconds: number, swing: number, lean: number, bob: number, arm: number): AnimationClip {
  const n = 9;
  const t = Array.from({ length: n }, (_, i) => (i / (n - 1)) * seconds);
  const ph = t.map((x) => (x / seconds) * Math.PI * 2);
  return new AnimationClip(name, seconds, [
    rot("thighL", t, ph.map((p) => qx(Math.sin(p) * swing))),
    rot("thighR", t, ph.map((p) => qx(-Math.sin(p) * swing))),
    rot("shinL", t, ph.map((p) => qx(Math.max(0, Math.cos(p)) * swing * 1.3))),
    rot("shinR", t, ph.map((p) => qx(Math.max(0, -Math.cos(p)) * swing * 1.3))),
    rot("armL", t, ph.map((p) => qxz(-Math.sin(p) * arm, 0.08))),
    rot("armR", t, ph.map((p) => qxz(Math.sin(p) * arm, -0.08))),
    rot("foreL", t, ph.map(() => qx(-0.3 - arm * 0.6))),
    rot("foreR", t, ph.map(() => qx(-0.3 - arm * 0.6))),
    rot("spine", t, ph.map((p) => qxz(lean, Math.sin(p) * 0.05))),
    new VectorKeyframeTrack("hips.position", t, ph.flatMap((p) => [0, 0.95 - bob + Math.abs(Math.cos(p)) * bob, 0])),
  ]);
}

function makeClips(): AnimationClip[] {
  const idleT = [0, 1, 2];
  return [
    new AnimationClip("Idle", 2, [
      rot("chest", idleT, [qx(0), qx(-0.04), qx(0)]),
      rot("armL", idleT, [qz(0.12), qz(0.16), qz(0.12)]),
      rot("armR", idleT, [qz(-0.12), qz(-0.16), qz(-0.12)]),
      rot("head", idleT, [qx(0), qx(0.05), qx(0)]),
      new VectorKeyframeTrack("hips.position", idleT, [0, 0.95, 0, 0, 0.935, 0, 0, 0.95, 0]),
    ]),
    gait("Walk", 1.0, 0.5, 0.04, 0.03, 0.4),
    gait("Run", 0.62, 1.0, 0.28, 0.08, 0.9),
    new AnimationClip("Jump", 0.8, [
      rot("thighL", [0, 0.2, 0.45, 0.8], [qx(0), qx(-0.9), qx(-0.3), qx(0)]),
      rot("thighR", [0, 0.2, 0.45, 0.8], [qx(0), qx(-0.9), qx(-0.5), qx(0)]),
      rot("shinL", [0, 0.2, 0.45, 0.8], [qx(0), qx(1.4), qx(0.6), qx(0)]),
      rot("shinR", [0, 0.2, 0.45, 0.8], [qx(0), qx(1.4), qx(0.9), qx(0)]),
      rot("armL", [0, 0.2, 0.45, 0.8], [qz(0.1), qxz(0.6, 0.3), qxz(-2.6, 0.3), qz(0.1)]),
      rot("armR", [0, 0.2, 0.45, 0.8], [qz(-0.1), qxz(0.6, -0.3), qxz(-2.6, -0.3), qz(-0.1)]),
      new VectorKeyframeTrack("hips.position", [0, 0.2, 0.45, 0.8], [0, 0.95, 0, 0, 0.7, 0, 0, 1.6, 0, 0, 0.95, 0]),
    ]),
    new AnimationClip("Wave", 1.4, [
      rot("armR", [0, 0.25, 1.15, 1.4], [qz(-0.1), qz(-2.7), qz(-2.7), qz(-0.1)]),
      rot("foreR", [0, 0.25, 0.45, 0.65, 0.85, 1.05, 1.4], [qz(0), qz(0.5), qz(-0.4), qz(0.5), qz(-0.4), qz(0.3), qz(0)]),
      rot("head", [0, 0.3, 1.1, 1.4], [qz(0), qz(-0.15), qz(-0.15), qz(0)]),
    ]),
  ];
}
