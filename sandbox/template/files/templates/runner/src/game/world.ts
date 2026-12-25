import { Color, DirectionalLight, Fog, HemisphereLight, Vector2, Vector3, type Mesh } from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";

import { addGradientSky, createWeather, isTouchDevice, type Game, type Weather } from "../kit";
import { THEME } from "./theme";

const GRADE = {
  uniforms: {
    tDiffuse: { value: null },
    uSaturation: { value: 1 },
    uContrast: { value: 1 },
    uWarmth: { value: 0 },
    uVignette: { value: 0 },
    uFlash: { value: 0 },
    uFlashColor: { value: new Color("#ffffff") },
    uAspect: { value: new Vector2(1, 1) },
  },
  vertexShader:  `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader:  `
uniform sampler2D tDiffuse; uniform float uSaturation; uniform float uContrast; uniform float uWarmth; uniform float uVignette;
uniform float uFlash; uniform vec3 uFlashColor; uniform vec2 uAspect;
varying vec2 vUv;
void main() {
  vec4 c = texture2D(tDiffuse, vUv);
  vec3 col = c.rgb;
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(l), col, uSaturation);
  col = (col - 0.5) * uContrast + 0.5;
  col += vec3(0.04, 0.01, -0.04) * uWarmth;
  vec2 v = (vUv - 0.5) * uAspect;
  col *= 1.0 - uVignette * smoothstep(0.35, 0.95, length(v) * 1.25);
  col = mix(col, uFlashColor, uFlash);
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), c.a);
}`,
};

export type World = {
  sun: DirectionalLight;
  hemi: HemisphereLight;
  sky: Mesh;
  weather: Weather;
  follow(position: Vector3, elapsed: number): void;
  flash(amount: number, color?: string): void;
  update(dt: number): void;
  drawCalls(): number;
};

export function createWorld(game: Game): World {
  const { scene, renderer, camera } = game;
  renderer.toneMappingExposure = THEME.light.exposure;
  scene.fog = new Fog(THEME.fog.color, THEME.fog.near, THEME.fog.far);
  camera.far = THEME.fog.far + 400;
  camera.updateProjectionMatrix();

  const skyDome = addGradientSky(game, { ...THEME.sky, radius: THEME.fog.far + 150, environment: false });
  const sky = skyDome.mesh;
  scene.background = new Color(THEME.fog.color);
  const sunDir = skyDome.sunDirection.clone();
  const weather = createWeather(scene, camera, { ...THEME.weather, area: 44, height: 26 }, game.quality);

  const hemi = new HemisphereLight(THEME.light.hemiSky, THEME.light.hemiGround, THEME.light.hemi);
  scene.add(hemi);
  const sun = new DirectionalLight(THEME.light.sun, THEME.light.sunIntensity);
  sun.castShadow = false;
  scene.add(sun, sun.target);

  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const wantBloom = THEME.grade.bloom.strength > 0 && (!isTouchDevice() || THEME.grade.bloom.onPhones);
  if (wantBloom) {
    composer.addPass(
      new UnrealBloomPass(new Vector2(game.width / 2, game.height / 2), THEME.grade.bloom.strength, THEME.grade.bloom.radius, THEME.grade.bloom.threshold),
    );
  }
  composer.addPass(new OutputPass());
  const grade = new ShaderPass(GRADE);
  const u = grade.uniforms as typeof GRADE.uniforms;
  u.uSaturation.value = THEME.grade.saturation;
  u.uContrast.value = THEME.grade.contrast;
  u.uWarmth.value = THEME.grade.warmth;
  u.uVignette.value = THEME.grade.vignette;
  composer.addPass(grade);

  const resize = (w: number, h: number) => {
    composer.setPixelRatio(renderer.getPixelRatio());
    composer.setSize(w, h);
    u.uAspect.value.set(w / Math.max(w, h), h / Math.max(w, h));
  };
  resize(game.width, game.height);
  game.onResize(resize);
  renderer.info.autoReset = false;
  game.setRender((dt) => {
    renderer.info.reset();
    composer.render(dt);
  });

  let flash = 0;
  return {
    sun,
    hemi,
    sky,
    weather,
    follow(position, elapsed) {
      skyDome.follow(position, elapsed);
      sun.position.copy(position).addScaledVector(sunDir, 40);
      sun.target.position.copy(position);
    },
    flash(amount, color = "#ffffff") {
      flash = Math.max(flash, amount);
      u.uFlashColor.value.set(color);
    },
    update(dt) {
      weather.update(dt, camera.position);
      flash = Math.max(0, flash - dt * 2.4);
      u.uFlash.value = flash;
    },
    drawCalls: () => renderer.info.render.calls,
  };
}
