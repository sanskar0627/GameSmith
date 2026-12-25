import { Color, DirectionalLight, Fog, HemisphereLight, Vector3 } from "three";

import { addGradientSky, addSky, createRenderPipeline, createWeather, tuneShadows, type Game, type GradientSky, type RenderPipeline, type Weather } from "../kit";
import type { LevelLook } from "./theme";

export type World = {
  pipeline: RenderPipeline;
  weather: Weather;
  apply(look: LevelLook): void;
  follow(position: Vector3): void;
  flash(amount: number): void;
  update(dt: number): void;
  drawCalls(): number;
};

function sunVector(elevation: number, azimuth: number) {
  return new Vector3().setFromSphericalCoords(1, ((90 - elevation) * Math.PI) / 180, (azimuth * Math.PI) / 180);
}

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
  const sky = addSky(game, { ...first.sky, background: first.sky.mode === "physical", sunLight: sun });
  let gradient: GradientSky | null = null;
  const sunDir = new Vector3();
  const shadows = game.quality !== "low" ? tuneShadows(sun, game, { radius: 18, softness: 2 }) : null;
  const pipeline = createRenderPipeline(game, { grade: first.grade, bloom: { strength: 0.3, radius: 0.4, threshold: 0.92 }, vignette: 0.22 });
  const weather = createWeather(scene, camera, { ...first.weather, area: 46, height: 28 }, game.quality);
  let tweaks: LevelLook["gradeTweaks"] = first.gradeTweaks;

  const apply = (look: LevelLook) => {
    fog.color.set(look.fog.color);
    fog.near = look.fog.near;
    fog.far = look.fog.far;
    hemi.color.set(look.light.hemiSky);
    hemi.groundColor.set(look.light.hemiGround);
    hemi.intensity = look.light.hemi;
    const physical = look.sky.mode === "physical";
    sky.update({ ...look.sky, background: physical, sunLight: sun });
    if (physical) {
      sunDir.copy(sky.sun);
      if (gradient) gradient.mesh.visible = false;
    } else {
      sunDir.copy(sunVector(look.sky.elevation, look.sky.azimuth));
      const options = {
        top: look.sky.top,
        horizon: look.sky.horizon,
        bottom: look.sky.bottom,
        sun: look.sky.sun,
        sunDirection: [sunDir.x, sunDir.y, sunDir.z] as [number, number, number],
        sunSize: look.sky.sunSize,
        clouds: look.sky.clouds,
        cloudColor: look.sky.cloudColor,
        stars: look.sky.stars,
        envIntensity: look.sky.envIntensity,
        radius: 1500,
      };
      if (gradient) gradient.update(options);
      else gradient = addGradientSky(game, options);
      gradient.mesh.visible = true;
      scene.background = new Color(look.fog.color);
    }
    sun.color.set(look.light.sun);
    sun.intensity = look.light.sunIntensity;
    pipeline.setGrade(look.grade);
    pipeline.setGrade(look.gradeTweaks);
    tweaks = look.gradeTweaks;
    weather.set({ ...look.weather, area: 46, height: 28 });
  };
  apply(first);

  renderer.info.autoReset = false;
  let calls = 0;
  let flash = 0;
  let elapsed = 0;
  return {
    pipeline,
    weather,
    apply,
    follow(position) {
      sun.target.position.copy(position);
      const offset = sunDir.clone().multiplyScalar(50);
      if (offset.y < 15) offset.y = 15;
      sun.position.copy(offset).add(position);
      shadows?.follow(position);
      gradient?.follow(camera.position, elapsed);
    },
    flash(amount) {
      flash = Math.max(flash, amount);
    },
    update(dt) {
      elapsed += dt;
      weather.update(dt, camera.position);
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
