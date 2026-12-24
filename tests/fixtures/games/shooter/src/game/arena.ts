/**
 * Neon Swarm arena: a glowing grid floor with pulsing walls.
 */
import { BoxGeometry, FogExp2, HemisphereLight, Mesh, MeshStandardMaterial, PlaneGeometry, type Scene } from "three";

import { makeGridTexture } from "../kit";

export const ARENA = 18;

export function buildArena(scene: Scene) {
  scene.fog = new FogExp2("#120424", 0.022);
  scene.add(new HemisphereLight("#2a0a4a", "#050010", 0.6));
  const grid = makeGridTexture("#ff2fd6", "#12051f", 8, 9);
  const floor = new Mesh(new PlaneGeometry(ARENA * 2, ARENA * 2), new MeshStandardMaterial({ map: grid, emissive: "#ffffff", emissiveMap: grid, emissiveIntensity: 0.35, roughness: 0.8 }));
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);
  const wallMat = new MeshStandardMaterial({ color: "#19e3ff", emissive: "#19e3ff", emissiveIntensity: 0.9 });
  const walls: Mesh[] = [];
  for (const [x, z, w, d] of [
    [0, -ARENA, ARENA * 2, 0.3],
    [0, ARENA, ARENA * 2, 0.3],
    [-ARENA, 0, 0.3, ARENA * 2],
    [ARENA, 0, 0.3, ARENA * 2],
  ] as const) {
    const wall = new Mesh(new BoxGeometry(w, 0.6, d), wallMat);
    wall.position.set(x, 0.3, z);
    scene.add(wall);
    walls.push(wall);
  }
  return {
    update(t: number) {
      wallMat.emissiveIntensity = 0.8 + Math.sin(t * 4) * 0.3;
      grid.offset.y = (t * 0.05) % 1;
    },
  };
}
