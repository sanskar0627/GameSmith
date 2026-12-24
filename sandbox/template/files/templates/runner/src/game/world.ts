import {
  BackSide,
  Color,
  DirectionalLight,
  Fog,
  HemisphereLight,
  Mesh,
  ShaderMaterial,
  SphereGeometry,
  Vector2,
  Vector3,
} from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";

import { isTouchDevice, type Game } from "../kit";
import { THEME } from "./theme";

/**
 * The look: gradient sky dome with sun and soft clouds, fog matched to the
 * horizon, hemisphere + sun light, and a post chain (optional bloom, then
 * color grading: saturation, contrast, warmth, vignette).
 */

const SKY_VERTEX = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww;
}`;

const SKY_FRAGMENT = /* glsl */ `
uniform vec3 uTop; uniform vec3 uHorizon; uniform vec3 uBottom; uniform vec3 uSun; uniform vec3 uSunDir;
uniform float uSunSize; uniform float uClouds; uniform float uTime;
varying vec3 vDir;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) { float v = 0.0; float a = 0.5; for (int i = 0; i < 4; i++) { v += a * noise(p); p *= 2.03; a *= 0.5; } return v; }
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 col = h > 0.0 ? mix(uHorizon, uTop, pow(clamp(h, 0.0, 1.0), 0.55)) : mix(uHorizon, uBottom, clamp(-h * 4.0, 0.0, 1.0));
  float s = max(dot(d, normalize(uSunDir)), 0.0);
  col += uSun * (smoothstep(1.0 - uSunSize, 1.0 - uSunSize * 0.6, s) * 1.6 + pow(s, 48.0) * 0.5 + pow(s, 6.0) * 0.12);
  if (uClouds > 0.0 && h > 0.0) {
    vec2 uv = d.xz / (h + 0.12) * 1.4 + vec2(uTime * 0.004, 0.0);
    float c = smoothstep(0.52, 0.85, fbm(uv * 1.6)) * uClouds * smoothstep(0.0, 0.18, h);
    col = mix(col, mix(vec3(1.0), uSun, 0.25), c * 0.85);
  }
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;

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
  vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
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
  /** Keeps the sky and sun centered on the player. */
  follow(position: Vector3, elapsed: number): void;
  /** Screen flash (0..1) in a color, e.g. on a crash. */
  flash(amount: number, color?: string): void;
  update(dt: number): void;
  drawCalls(): number;
};

export function createWorld(game: Game): World {
  const { scene, renderer, camera } = game;
  renderer.toneMappingExposure = THEME.light.exposure;
  scene.fog = new Fog(THEME.fog.color, THEME.fog.near, THEME.fog.far);
  scene.background = new Color(THEME.fog.color);
  camera.far = THEME.fog.far + 400;
  camera.updateProjectionMatrix();

  const sunDir = new Vector3(...THEME.sky.sunDirection).normalize();
  const sky = new Mesh(
    new SphereGeometry(THEME.fog.far + 150, 32, 16),
    new ShaderMaterial({
      vertexShader: SKY_VERTEX,
      fragmentShader: SKY_FRAGMENT,
      side: BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        uTop: { value: new Color(THEME.sky.top) },
        uHorizon: { value: new Color(THEME.sky.horizon) },
        uBottom: { value: new Color(THEME.sky.bottom) },
        uSun: { value: new Color(THEME.sky.sun) },
        uSunDir: { value: sunDir },
        uSunSize: { value: THEME.sky.sunSize },
        uClouds: { value: THEME.sky.clouds },
        uTime: { value: 0 },
      },
    }),
  );
  sky.renderOrder = -1;
  sky.frustumCulled = false;
  scene.add(sky);

  const hemi = new HemisphereLight(THEME.light.hemiSky, THEME.light.hemiGround, THEME.light.hemi);
  scene.add(hemi);
  const sun = new DirectionalLight(THEME.light.sun, THEME.light.sunIntensity);
  sun.castShadow = false;
  scene.add(sun, sun.target);

  // Post: bloom (desktop, or phones when the theme asks) and grading.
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
  // Count draw calls over the whole post chain (the playtest reads it).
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
    follow(position, elapsed) {
      sky.position.copy(position);
      (sky.material as ShaderMaterial).uniforms.uTime!.value = elapsed;
      sun.position.copy(position).addScaledVector(sunDir, 40);
      sun.target.position.copy(position);
    },
    flash(amount, color = "#ffffff") {
      flash = Math.max(flash, amount);
      u.uFlashColor.value.set(color);
    },
    update(dt) {
      flash = Math.max(0, flash - dt * 2.4);
      u.uFlash.value = flash;
    },
    drawCalls: () => renderer.info.render.calls,
  };
}
