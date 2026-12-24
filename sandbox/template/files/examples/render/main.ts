import {
  BoxGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  IcosahedronGeometry,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  SphereGeometry,
  TorusGeometry,
  TorusKnotGeometry,
  Vector3,
} from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";

import { addRoomEnvironment, addSky, createRenderPipeline, GRADES, makeNoiseTexture, telemetry, tuneShadows } from "../../src/kit";
import { exampleGame, showcaseLabel } from "../shared";

const params = new URLSearchParams(location.search);
const game = exampleGame({ fov: 38 });
const key = new DirectionalLight("#fff2e0", 2.4);
game.scene.add(key, key.target);
if (params.get("env") === "room") {
  addRoomEnvironment(game, 0.8);
  game.scene.background = new Color("#1d1830");
  key.position.set(4, 8, 5);
} else addSky(game, { elevation: 22, azimuth: 230, clouds: 0.4, sunLight: key, envIntensity: 0.9 });
tuneShadows(key, game, { radius: 8, softness: 4 });

const names = Object.keys(GRADES) as (keyof typeof GRADES)[];
const fixedGrade = params.get("grade") as keyof typeof GRADES | null;
let gradeIndex = fixedGrade ? Math.max(0, names.indexOf(fixedGrade)) : 1;
const look = createRenderPipeline(game, {
  grade: names[gradeIndex],
  toneMapping: (params.get("tm") as "aces" | "agx" | null) ?? "aces",
  bloom: { strength: 0.5, radius: 0.5 },
  ssao: { radius: 0.6, intensity: 1.2 },
  outline: { color: "#ffe27a", thickness: 2, strength: 5, glow: 0.4 },
  vignette: 0.35,
  grain: 0.02,
});

const shadow = <T extends Mesh>(m: T, y = 0) => {
  m.castShadow = m.receiveShadow = true;
  m.position.y += y;
  game.scene.add(m);
  return m;
};

// Plinth and floor.
const floor = shadow(new Mesh(new CylinderGeometry(9, 9, 0.4, 72), new MeshStandardMaterial({ color: "#d8d2c8", roughness: 0.85, map: makeNoiseTexture("#d8d2c8", 0.05, 4, 4) })), -0.2);
floor.receiveShadow = true;
const plinth = shadow(new Mesh(new RoundedBoxGeometry(5.6, 0.6, 3.2, 4, 0.12), new MeshStandardMaterial({ color: "#2b2d3a", roughness: 0.35 })), 0.3);

// Materials gallery.
const gold = new MeshStandardMaterial({ color: "#f5c36b", metalness: 1, roughness: 0.22 });
const chrome = new MeshStandardMaterial({ color: "#ffffff", metalness: 1, roughness: 0.05 });
const copper = new MeshStandardMaterial({ color: "#e08a5a", metalness: 1, roughness: 0.4 });
const clay = new MeshStandardMaterial({ color: "#e25d4b", roughness: 0.9 });
const jade = new MeshPhysicalMaterial({ color: "#4fbf9a", roughness: 0.15, clearcoat: 1, clearcoatRoughness: 0.1 });
const glass = new MeshPhysicalMaterial({ color: "#bfe8ff", roughness: 0.05, transmission: 1, thickness: 0.6, ior: 1.45 });
const neon = new MeshStandardMaterial({ color: "#200826", emissive: "#ff3df2", emissiveIntensity: 2.2 });

const spheres = [gold, chrome, copper].map((m, i) => {
  const s = shadow(new Mesh(new SphereGeometry(0.45, 48, 32), m));
  s.position.set(-2 + i * 1.05, 1.05, 0.7);
  return s;
});
const knot = shadow(new Mesh(new TorusKnotGeometry(0.5, 0.17, 160, 24), jade));
knot.position.set(1.65, 1.35, 0.2);
const gem = shadow(new Mesh(new IcosahedronGeometry(0.55, 0), glass));
gem.position.set(0.3, 1.2, -0.6);
const ring = shadow(new Mesh(new TorusGeometry(0.7, 0.07, 16, 96), neon));
ring.position.set(-1.1, 1.45, -0.75);
// Stacked blocks for ambient occlusion in the corners.
for (let i = 0; i < 3; i++) {
  const b = shadow(new Mesh(new BoxGeometry(0.6, 0.6, 0.6), clay));
  b.position.set(3.8 + (i === 2 ? 0.3 : i * 0.62), 0.3 + (i === 2 ? 0.6 : 0), -1);
  b.rotation.y = i * 0.2;
}
const pillar = shadow(new Mesh(new CylinderGeometry(0.35, 0.45, 2.6, 32), new MeshStandardMaterial({ color: "#f1ece3", roughness: 0.7 })));
pillar.position.set(-4.4, 1.3, -1.6);

look.outline([knot]);
// Pull back on portrait screens so the whole plinth stays in frame.
const frame = () => {
  const back = game.camera.aspect < 1 ? 1 / game.camera.aspect : 1;
  game.camera.position.set(0.4, 3.1 * back, 7.6 * back);
  game.camera.lookAt(new Vector3(0, 0.95, 0));
};
frame();
game.onResize(frame);

let timer = 0;
const apply = (i: number) => {
  gradeIndex = i;
  look.setGrade(names[i]!);
};
game.onUpdate((dt, t) => {
  knot.rotation.y += dt * 0.4;
  gem.rotation.y -= dt * 0.6;
  ring.rotation.x = Math.sin(t * 0.8) * 0.4;
  spheres.forEach((s, i) => (s.position.y = 1.05 + Math.sin(t * 1.5 + i) * 0.04));
  if (!fixedGrade) {
    timer += dt;
    if (timer > 3) {
      timer = 0;
      apply((gradeIndex + 1) % names.length);
    }
  }
  const tm = telemetry();
  tm.state = "playing";
  tm.data.grade = names[gradeIndex]!;
  tm.data.tier = look.tier;
});
void plinth;
showcaseLabel(game, "Rendering", () => [`grade: ${names[gradeIndex]} · tone: ${params.get("tm") ?? "aces"}`, `tier ${look.tier}: ${look.ao ? "AO " : ""}${look.bloom ? "bloom " : ""}outline`]);
game.start();
