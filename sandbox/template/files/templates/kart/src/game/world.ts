import { Color, DirectionalLight, Fog, HemisphereLight, Vector3 } from "three";

import { addGradientSky, addSky, createRenderPipeline, createWeather, tuneShadows, type Game, type RenderPipeline, type Weather } from "../kit";
import { THEME } from "./theme";

export type World = {
  pipeline: RenderPipeline;
  sun: DirectionalLight;
  weather: Weather;
  follow(position: Vector3): void;
  flash(amount: number): void;
  update(dt: number): void;
  drawCalls(): number;
};

function sunVector(elevation: number, azimuth: number) {
  const phi = ((90 - elevation) * Math.PI) / 180;
  const theta = (azimuth * Math.PI) / 180;
  return new Vector3().setFromSphericalCoords(1, phi, theta);
}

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
  let sunDir: Vector3;
  let gradient: ReturnType<typeof addGradientSky> | null = null;
  if (THEME.sky.mode === "gradient") {
    sunDir = sunVector(THEME.sky.elevation, THEME.sky.azimuth);
    gradient = addGradientSky(game, {
      top: THEME.sky.top,
      horizon: THEME.sky.horizon,
      bottom: THEME.sky.bottom,
      sun: THEME.sky.sun,
      sunDirection: [sunDir.x, sunDir.y, sunDir.z],
      sunSize: THEME.sky.sunSize,
      clouds: THEME.sky.clouds,
      cloudColor: THEME.sky.cloudColor,
      stars: THEME.sky.stars,
      envIntensity: THEME.sky.envIntensity,
      radius: THEME.fog.far + 900,
    });
  } else {
    sunDir = addSky(game, { ...THEME.sky, sunLight: sun }).sun.clone();
  }
  sun.color.set(THEME.light.sun);
  sun.intensity = THEME.light.sunIntensity;
  const shadows = game.quality !== "low" ? tuneShadows(sun, game, { radius: 26, softness: 2 }) : null;
  if (!shadows) sun.castShadow = false;
  const offset = sunDir.clone().multiplyScalar(60);
  if (offset.y < 12) offset.y = 12;
  const weather = createWeather(scene, camera, { ...THEME.weather, area: 60, height: 30 }, game.quality);

  const pipeline = createRenderPipeline(game, {
    grade: THEME.grade,
    bloom: THEME.bloom.strength > 0 ? THEME.bloom : false,
    vignette: THEME.vignette,
  });
  pipeline.setGrade(THEME.gradeTweaks);

  renderer.info.autoReset = false;
  let calls = 0;
  let flash = 0;
  let elapsed = 0;
  return {
    pipeline,
    sun,
    weather,
    follow(position) {
      sun.target.position.copy(position);
      sun.position.copy(position).add(offset);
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
        pipeline.setGrade({ ...THEME.gradeTweaks, exposure: (THEME.gradeTweaks.exposure ?? 1) + flash * 0.8 });
      }
    },
    drawCalls: () => calls,
  };
}
