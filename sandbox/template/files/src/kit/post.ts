import { Vector2, type PerspectiveCamera, type OrthographicCamera, type Scene, type WebGLRenderer } from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";

import type { Game } from "./engine";

/**
 * Post-processing in one call: bloom, vignette, film grain and a CRT look.
 *
 *   const post = createPost(game, { bloom: { strength: 1.1, radius: 0.5, threshold: 0.15 }, vignette: 0.35 });
 *   // createPost takes over game rendering; post.bloom?.strength can be animated.
 *
 * Bloom only makes sense when bright things are emissive. Keep thresholds
 * high enough that the whole scene does not glow.
 */
export type PostOptions = {
  bloom?: { strength?: number; radius?: number; threshold?: number };
  /** 0..1 darkening toward the corners. */
  vignette?: number;
  /** 0..0.2 animated film grain. */
  grain?: number;
  /** Retro CRT: scanline strength, barrel curvature, chromatic offset. */
  crt?: { scanlines?: number; curvature?: number; chromatic?: number };
};

const FinishShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uVignette: { value: 0 },
    uGrain: { value: 0 },
    uScan: { value: 0 },
    uCurve: { value: 0 },
    uChroma: { value: 0 },
    uResolution: { value: new Vector2(1, 1) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime, uVignette, uGrain, uScan, uCurve, uChroma;
    uniform vec2 uResolution;
    varying vec2 vUv;
    float rand(vec2 co) { return fract(sin(dot(co, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      vec2 uv = vUv;
      if (uCurve > 0.0) {
        vec2 c = uv * 2.0 - 1.0;
        c *= 1.0 + uCurve * dot(c, c) * 0.5;
        uv = c * 0.5 + 0.5;
        if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
      }
      vec4 color = texture2D(tDiffuse, uv);
      if (uChroma > 0.0) {
        color.r = texture2D(tDiffuse, uv + vec2(uChroma, 0.0)).r;
        color.b = texture2D(tDiffuse, uv - vec2(uChroma, 0.0)).b;
      }
      if (uScan > 0.0) color.rgb *= 1.0 - uScan * (0.5 + 0.5 * sin(uv.y * uResolution.y * 3.14159));
      if (uVignette > 0.0) {
        float d = distance(uv, vec2(0.5));
        color.rgb *= mix(1.0, smoothstep(0.85, 0.25, d), uVignette);
      }
      if (uGrain > 0.0) color.rgb += (rand(uv * uResolution + uTime) - 0.5) * uGrain;
      gl_FragColor = color;
    }`,
};

export type Post = {
  composer: EffectComposer;
  bloom: UnrealBloomPass | null;
  setSize(width: number, height: number): void;
};

export function createPost(
  game: Pick<Game, "renderer" | "scene" | "camera" | "setRender" | "onResize" | "width" | "height">,
  options: PostOptions = {},
  scene: Scene = game.scene,
  camera: PerspectiveCamera | OrthographicCamera = game.camera,
): Post {
  const renderer: WebGLRenderer = game.renderer;
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  let bloom: UnrealBloomPass | null = null;
  if (options.bloom) {
    bloom = new UnrealBloomPass(
      new Vector2(game.width, game.height),
      options.bloom.strength ?? 0.9,
      options.bloom.radius ?? 0.4,
      options.bloom.threshold ?? 0.2,
    );
    composer.addPass(bloom);
  }
  composer.addPass(new OutputPass());
  let finish: ShaderPass | null = null;
  if (options.vignette || options.grain || options.crt) {
    finish = new ShaderPass(FinishShader);
    const u = finish.uniforms;
    u.uVignette!.value = options.vignette ?? 0;
    u.uGrain!.value = options.grain ?? 0;
    u.uScan!.value = options.crt?.scanlines ?? 0;
    u.uCurve!.value = options.crt?.curvature ?? 0;
    u.uChroma!.value = options.crt?.chromatic ?? 0;
    composer.addPass(finish);
  }
  const setSize = (w: number, h: number) => {
    composer.setPixelRatio(renderer.getPixelRatio());
    composer.setSize(w, h);
    if (finish) finish.uniforms.uResolution!.value.set(w, h);
  };
  setSize(game.width, game.height);
  game.onResize(setSize);
  let time = 0;
  game.setRender((dt) => {
    time += dt;
    if (finish) finish.uniforms.uTime!.value = time;
    composer.render(dt);
  });
  return { composer, bloom, setSize };
}
