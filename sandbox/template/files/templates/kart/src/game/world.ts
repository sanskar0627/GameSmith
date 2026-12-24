import { Color, DirectionalLight, Fog, HemisphereLight, type Vector3 } from "three";

import { addSky, createRenderPipeline, tuneShadows, type Game, type RenderPipeline } from "../kit";
import { THEME } from "./theme";

export type World = {
  pipeline: RenderPipeline;
  sun: DirectionalLight;
  follow(position: Vector3): void;
  flash(amount: number): void;
  update(dt: number): void;
  drawCalls(): number;
};

export function createWorld(game: Game): World {
  const { scene, renderer, camera } = game;
  scene.fog = new Fog(THEME.fog.color, THEME.fog.near, THEME.fog.far);
  scene.background = new Color(THEME.fog.color);
  camera.far = THEME.fog.far + 1200;
  camera.near = 0.3;
  camera.updateProjectionMatrix();

  const hemi = new HemisphereLight(THEME.light.hemiSky, THEME.light.hemiGround, THEME.light.hemi);
  scene.add(hemi);
  const sun = new DirectionalLight(THEME.light.sun, THEME.light.sunIntensity);
  scene.add(sun, sun.target);
  const sky = addSky(game, { ...THEME.sky, sunLight: sun });
  sun.color.set(THEME.light.sun);
  sun.intensity = THEME.light.sunIntensity;
  const shadows = game.quality !== "low" ? tuneShadows(sun, game, { radius: 26, softness: 2 }) : null;
  if (!shadows) sun.castShadow = false;
  const offset = sky.sun.clone().multiplyScalar(60);

  const pipeline = createRenderPipeline(game, {
    grade: THEME.grade,
    bloom: THEME.bloom.strength > 0 ? THEME.bloom : false,
    vignette: THEME.vignette,
  });
  pipeline.setGrade(THEME.gradeTweaks);

  renderer.info.autoReset = false;
  let calls = 0;
  let flash = 0;
  return {
    pipeline,
    sun,
    follow(position) {
      sun.target.position.copy(position);
      sun.position.copy(position).add(offset);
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
        pipeline.setGrade({ ...THEME.gradeTweaks, exposure: (THEME.gradeTweaks.exposure ?? 1) + flash * 0.8 });
      }
    },
    drawCalls: () => calls,
  };
}
