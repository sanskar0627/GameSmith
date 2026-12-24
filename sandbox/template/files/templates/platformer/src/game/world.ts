import { Color, DirectionalLight, Fog, HemisphereLight, type Vector3 } from "three";

import { addSky, createRenderPipeline, tuneShadows, type Game, type RenderPipeline } from "../kit";
import type { LevelLook } from "./theme";

export type World = {
  pipeline: RenderPipeline;
  apply(look: LevelLook): void;
  follow(position: Vector3): void;
  flash(amount: number): void;
  update(dt: number): void;
  drawCalls(): number;
};

export function createWorld(game: Game, first: LevelLook): World {
  const { scene, renderer, camera } = game;
  const fog = new Fog(first.fog.color, first.fog.near, first.fog.far);
  scene.fog = fog;
  scene.background = new Color(first.fog.color);
  camera.near = 0.2;
  camera.far = 2000;
  camera.updateProjectionMatrix();
  const hemi = new HemisphereLight(first.light.hemiSky, first.light.hemiGround, first.light.hemi);
  const sun = new DirectionalLight(first.light.sun, first.light.sunIntensity);
  scene.add(hemi, sun, sun.target);
  const sky = addSky(game, { ...first.sky, sunLight: sun });
  const shadows = game.quality !== "low" ? tuneShadows(sun, game, { radius: 18, softness: 2 }) : null;
  const pipeline = createRenderPipeline(game, { grade: first.grade, bloom: { strength: 0.3, radius: 0.4, threshold: 0.92 }, vignette: 0.22 });
  let tweaks: LevelLook["gradeTweaks"] = first.gradeTweaks;

  const apply = (look: LevelLook) => {
    fog.color.set(look.fog.color);
    fog.near = look.fog.near;
    fog.far = look.fog.far;
    hemi.color.set(look.light.hemiSky);
    hemi.groundColor.set(look.light.hemiGround);
    hemi.intensity = look.light.hemi;
    sky.update({ ...look.sky, sunLight: sun });
    sun.color.set(look.light.sun);
    sun.intensity = look.light.sunIntensity;
    pipeline.setGrade(look.grade);
    pipeline.setGrade(look.gradeTweaks);
    tweaks = look.gradeTweaks;
  };
  apply(first);

  renderer.info.autoReset = false;
  let calls = 0;
  let flash = 0;
  return {
    pipeline,
    apply,
    follow(position) {
      sun.target.position.copy(position);
      sun.position.copy(sky.sun).multiplyScalar(50).add(position);
      shadows?.follow(position);
    },
    flash(amount) {
      flash = Math.max(flash, amount);
    },
    update(dt) {
      calls = renderer.info.render.calls;
      renderer.info.reset();
      if (flash > 0) {
        flash = Math.max(0, flash - dt * 2.5);
        pipeline.setGrade({ ...tweaks, exposure: (tweaks.exposure ?? 1) + flash });
      }
    },
    drawCalls: () => calls,
  };
}
