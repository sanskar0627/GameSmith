import {
  ACESFilmicToneMapping,
  AgXToneMapping,
  Color,
  CubeCamera,
  HalfFloatType,
  MathUtils,
  NeutralToneMapping,
  PMREMGenerator,
  Scene,
  Vector2,
  Vector3,
  WebGLCubeRenderTarget,
  WebGLRenderTarget,
  type DirectionalLight,
  type Object3D,
  type Texture,
  type WebGLRenderer,
} from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { Sky } from "three/examples/jsm/objects/Sky.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { FXAAPass } from "three/examples/jsm/postprocessing/FXAAPass.js";
import { GTAOPass } from "three/examples/jsm/postprocessing/GTAOPass.js";
import { OutlinePass } from "three/examples/jsm/postprocessing/OutlinePass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { SMAAPass } from "three/examples/jsm/postprocessing/SMAAPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";

import type { Game, QualityTier } from "./engine";

export type Grade = {
  exposure?: number;
  lift?: number | [number, number, number];
  gamma?: number | [number, number, number];
  gain?: number | [number, number, number];
  saturation?: number;
  contrast?: number;
  warmth?: number;
  tint?: number;
  shadows?: string;
  highlights?: string;
  split?: number;
};

export const GRADES = {
  neutral: {},
  golden: { warmth: 0.45, saturation: 1.12, contrast: 1.06, lift: [0.02, 0.01, 0], highlights: "#ffd7a0", split: 0.2 },
  moonlit: { warmth: -0.5, saturation: 0.85, contrast: 1.1, gamma: 0.95, shadows: "#1b2a5a", highlights: "#bfe3ff", split: 0.3 },
  cinematic: { contrast: 1.14, saturation: 1.05, shadows: "#0f4c5c", highlights: "#ffb070", split: 0.32 },
  vivid: { saturation: 1.3, contrast: 1.08, gain: 1.04 },
  noir: { saturation: 0, contrast: 1.35, gamma: 0.92 },
  dreamy: { lift: 0.06, contrast: 0.9, saturation: 0.92, warmth: 0.15, highlights: "#ffe6f2", shadows: "#5b4a8a", split: 0.22 },
  retro: { lift: [0.05, 0.06, 0.03], contrast: 0.95, saturation: 0.8, warmth: 0.25, tint: -0.15, gamma: 1.05 },
  neon: { contrast: 1.2, saturation: 1.25, shadows: "#2a0a5e", highlights: "#5ff7ff", split: 0.28, lift: -0.02 },
  bleak: { saturation: 0.55, contrast: 1.15, tint: -0.25, gamma: 0.9, shadows: "#16241c" },
} satisfies Record<string, Grade>;

export type PipelineOptions = {
  grade?: keyof typeof GRADES | Grade;
  toneMapping?: "aces" | "agx" | "neutral";
  bloom?: { strength?: number; radius?: number; threshold?: number } | false;
  ssao?: boolean | { radius?: number; intensity?: number };
  outline?: { color?: string; hidden?: string; thickness?: number; strength?: number; glow?: number; pulse?: number };
  aa?: "auto" | "msaa" | "smaa" | "fxaa" | "none";
  vignette?: number;
  grain?: number;
  tier?: QualityTier;
};

export type RenderPipeline = {
  composer: EffectComposer;
  tier: QualityTier;
  bloom: UnrealBloomPass | null;
  ao: GTAOPass | null;
  outlinePass: OutlinePass | null;
  outline(objects: Object3D[]): void;
  setGrade(grade: keyof typeof GRADES | Grade): void;
  setTier(tier: QualityTier): void;
  setVignette(amount: number): void;
  dispose(): void;
};

const GradeShader = {
  uniforms: {
    tDiffuse: { value: null as Texture | null },
    uLift: { value: new Vector3() },
    uGamma: { value: new Vector3(1, 1, 1) },
    uGain: { value: new Vector3(1, 1, 1) },
    uWhite: { value: new Vector3(1, 1, 1) },
    uSat: { value: 1 },
    uContrast: { value: 1 },
    uShadows: { value: new Color(0.5, 0.5, 0.5) },
    uHighlights: { value: new Color(0.5, 0.5, 0.5) },
    uSplit: { value: 0 },
    uVignette: { value: 0.25 },
    uGrain: { value: 0 },
    uTime: { value: 0 },
    uResolution: { value: new Vector2(1, 1) },
  },
  vertexShader:  `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader:  `
    uniform sampler2D tDiffuse;
    uniform vec3 uLift, uGamma, uGain, uWhite, uShadows, uHighlights;
    uniform float uSat, uContrast, uSplit, uVignette, uGrain, uTime;
    uniform vec2 uResolution;
    varying vec2 vUv;
    float rand(vec2 co) { return fract(sin(dot(co, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      vec4 src = texture2D(tDiffuse, vUv);
      vec3 c = src.rgb * uWhite;
      c = c * uGain + uLift * (1.0 - c);
      c = pow(max(c, vec3(0.0)), 1.0 / uGamma);
      c = (c - 0.5) * uContrast + 0.5;
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(l), c, uSat);
      if (uSplit > 0.0) {
        c += (uShadows - 0.5) * uSplit * (1.0 - smoothstep(0.0, 0.6, l));
        c += (uHighlights - 0.5) * uSplit * smoothstep(0.4, 1.0, l);
      }
      if (uVignette > 0.0) {
        vec2 d = (vUv - 0.5) * vec2(uResolution.x / uResolution.y, 1.0);
        c *= mix(1.0, smoothstep(0.95, 0.2, length(d)), uVignette);
      }
      if (uGrain > 0.0) c += (rand(vUv * uResolution + fract(uTime)) - 0.5) * uGrain;
      gl_FragColor = vec4(clamp(c, 0.0, 1.0), src.a);
    }`,
};

const vec = (v: number | [number, number, number] | undefined, fallback: number) => (Array.isArray(v) ? new Vector3(...v) : new Vector3().setScalar(v ?? fallback));

export function createRenderPipeline(game: Game, options: PipelineOptions = {}): RenderPipeline {
  const renderer = game.renderer;
  renderer.toneMapping = options.toneMapping === "agx" ? AgXToneMapping : options.toneMapping === "neutral" ? NeutralToneMapping : ACESFilmicToneMapping;
  let grade: Grade = typeof options.grade === "string" ? { ...GRADES[options.grade] } : { ...(options.grade ?? {}) };
  let vignette = options.vignette ?? 0.25;
  let selected: Object3D[] = [];
  let time = 0;

  const gradePass = new ShaderPass(GradeShader);
  const applyGrade = () => {
    const u = gradePass.uniforms;
    renderer.toneMappingExposure = grade.exposure ?? 1;
    u.uLift!.value.copy(vec(grade.lift, 0));
    u.uGamma!.value.copy(vec(grade.gamma, 1));
    u.uGain!.value.copy(vec(grade.gain, 1));
    const w = MathUtils.clamp(grade.warmth ?? 0, -1, 1) * 0.12;
    const t = MathUtils.clamp(grade.tint ?? 0, -1, 1) * 0.08;
    u.uWhite!.value.set(1 + w + t * 0.5, 1 - t, 1 - w + t * 0.5);
    u.uSat!.value = grade.saturation ?? 1;
    u.uContrast!.value = grade.contrast ?? 1;
    u.uShadows!.value.set(grade.shadows ?? "#808080");
    u.uHighlights!.value.set(grade.highlights ?? "#808080");
    u.uSplit!.value = grade.shadows || grade.highlights ? (grade.split ?? 0.25) : 0;
    u.uVignette!.value = vignette;
    u.uGrain!.value = options.grain ?? 0;
  };
  applyGrade();

  let composer!: EffectComposer;
  let bloom: UnrealBloomPass | null = null;
  let ao: GTAOPass | null = null;
  let outlinePass: OutlinePass | null = null;
  let aaPass: FXAAPass | SMAAPass | null = null;

  const build = (tier: QualityTier) => {
    composer?.dispose();
    ao?.dispose();
    const aa = options.aa && options.aa !== "auto" ? options.aa : tier === "high" ? "msaa" : tier === "med" ? "fxaa" : "none";
    const size = renderer.getDrawingBufferSize(new Vector2());
    const target = new WebGLRenderTarget(size.x, size.y, { type: HalfFloatType, samples: aa === "msaa" ? 4 : 0 });
    composer = new EffectComposer(renderer, target);
    composer.addPass(new RenderPass(game.scene, game.camera));
    ao = null;
    if (options.ssao && tier !== "low") {
      const o = typeof options.ssao === "object" ? options.ssao : {};
      ao = new GTAOPass(game.scene, game.camera, game.width, game.height);
      ao.updateGtaoMaterial({ radius: o.radius ?? 0.5, distanceExponent: 1, thickness: 1, scale: 1, samples: tier === "high" ? 16 : 8 });
      ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: tier === "high" ? 8 : 4, rings: 2, samples: tier === "high" ? 16 : 8 });
      ao.blendIntensity = o.intensity ?? 1;
      composer.addPass(ao);
    }
    bloom = null;
    if (options.bloom !== false && options.bloom && tier !== "low") {
      bloom = new UnrealBloomPass(new Vector2(game.width, game.height), options.bloom.strength ?? 0.6, options.bloom.radius ?? 0.4, options.bloom.threshold ?? 1);
      composer.addPass(bloom);
    }
    outlinePass = null;
    if (options.outline) {
      const o = options.outline;
      outlinePass = new OutlinePass(new Vector2(game.width, game.height), game.scene, game.camera, selected);
      outlinePass.visibleEdgeColor.set(o.color ?? "#ffffff");
      outlinePass.hiddenEdgeColor.set(o.hidden ?? o.color ?? "#ffffff").multiplyScalar(0.35);
      outlinePass.edgeThickness = o.thickness ?? 1.5;
      outlinePass.edgeStrength = o.strength ?? 4;
      outlinePass.edgeGlow = o.glow ?? 0;
      outlinePass.pulsePeriod = o.pulse ?? 0;
      composer.addPass(outlinePass);
    }
    composer.addPass(new OutputPass());
    composer.addPass(gradePass);
    aaPass = aa === "fxaa" ? new FXAAPass() : aa === "smaa" ? new SMAAPass() : null;
    if (aaPass) composer.addPass(aaPass);
    resize(game.width, game.height);
    pipeline.composer = composer;
    pipeline.bloom = bloom;
    pipeline.ao = ao;
    pipeline.outlinePass = outlinePass;
    pipeline.tier = tier;
  };

  const resize = (w: number, h: number) => {
    composer.setPixelRatio(renderer.getPixelRatio());
    composer.setSize(w, h);
    gradePass.uniforms.uResolution!.value.set(w, h);
  };

  const pipeline: RenderPipeline = {
    composer: undefined as unknown as EffectComposer,
    tier: options.tier ?? game.quality,
    bloom: null,
    ao: null,
    outlinePass: null,
    outline(objects) {
      selected = objects;
      if (outlinePass) outlinePass.selectedObjects = objects;
    },
    setGrade(next) {
      grade = typeof next === "string" ? { ...GRADES[next] } : { ...grade, ...next };
      applyGrade();
    },
    setTier(tier) {
      if (tier !== pipeline.tier) build(tier);
    },
    setVignette(amount) {
      vignette = amount;
      applyGrade();
    },
    dispose() {
      offResize();
      offQuality();
      composer.dispose();
      ao?.dispose();
      game.setRender(() => renderer.render(game.scene, game.camera));
    },
  };

  build(pipeline.tier);
  const offResize = game.onResize(resize);
  const offQuality = options.tier ? () => {} : game.onQuality((t) => pipeline.setTier(t));
  game.setRender((dt) => {
    time += dt;
    gradePass.uniforms.uTime!.value = time;
    composer.render(dt);
  });
  return pipeline;
}

export function addRoomEnvironment(game: Pick<Game, "renderer" | "scene">, intensity = 1): Texture {
  const pmrem = new PMREMGenerator(game.renderer);
  const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();
  game.scene.environment = env;
  game.scene.environmentIntensity = intensity;
  return env;
}

export type SkyOptions = {
  elevation?: number;
  azimuth?: number;
  turbidity?: number;
  rayleigh?: number;
  clouds?: number;
  background?: boolean;
  baked?: boolean;
  envIntensity?: number;
  brightness?: number;
  sunLight?: DirectionalLight;
};

function makeSky(): Sky {
  const sky = new Sky();
  const m = sky.material;
  m.uniforms.skyGain = { value: 0.5 };
  m.fragmentShader = `uniform float skyGain;\n${m.fragmentShader.replace("gl_FragColor = vec4( texColor, 1.0 );", "vec3 skyC = texColor * skyGain; skyC *= min( 1.0, 0.95 / max( max( skyC.r, skyC.g ), max( skyC.b, 1e-4 ) ) ); gl_FragColor = vec4( skyC, 1.0 );")}`;
  return sky;
}

export function addSky(game: Pick<Game, "renderer" | "scene" | "camera"> & Partial<Pick<Game, "quality">>, options: SkyOptions = {}) {
  const sky = makeSky();
  sky.scale.setScalar(Math.min(4500, game.camera.far * 0.9));
  const sun = new Vector3();
  const pmrem = new PMREMGenerator(game.renderer);
  const envScene = new Scene();
  const envSky = makeSky();
  envSky.scale.setScalar(10);
  envScene.add(envSky);
  let env: WebGLRenderTarget | null = null;
  let cube: WebGLCubeRenderTarget | null = null;
  let current: SkyOptions = { ...options };

  const update = (next: SkyOptions = {}) => {
    current = { ...current, ...next };
    const o = current;
    const phi = MathUtils.degToRad(90 - (o.elevation ?? 25));
    const theta = MathUtils.degToRad(o.azimuth ?? 140);
    sun.setFromSphericalCoords(1, phi, theta);
    for (const s of [sky, envSky]) {
      const u = s.material.uniforms;
      u.sunPosition!.value.copy(sun);
      u.turbidity!.value = o.turbidity ?? 4;
      u.rayleigh!.value = o.rayleigh ?? 1.5;
      u.mieCoefficient!.value = 0.005;
      u.mieDirectionalG!.value = 0.8;
      u.cloudCoverage!.value = o.clouds ?? 0.35;
      u.cloudDensity!.value = (o.clouds ?? 0.35) > 0 ? 0.5 : 0;
      u.skyGain!.value = o.brightness ?? 0.5;
    }
    envSky.material.uniforms.showSunDisc!.value = 0;
    env?.dispose();
    env = pmrem.fromScene(envScene, 0, 0.1, 1000);
    game.scene.environment = env.texture;
    game.scene.environmentIntensity = o.envIntensity ?? 1;
    const bake = o.baked ?? game.quality === "low";
    if (o.background !== false && bake) {
      sky.removeFromParent();
      cube ??= new WebGLCubeRenderTarget(256, { type: HalfFloatType });
      const bakeScene = new Scene();
      const bakeSky = makeSky();
      bakeSky.scale.setScalar(10);
      for (const [k, u] of Object.entries(sky.material.uniforms)) bakeSky.material.uniforms[k]!.value = u.value;
      bakeScene.add(bakeSky);
      new CubeCamera(0.1, 100, cube).update(game.renderer, bakeScene);
      bakeSky.material.dispose();
      game.scene.background = cube.texture;
    } else if (o.background !== false) {
      if (!sky.parent) game.scene.add(sky);
      game.scene.background = null;
    } else sky.removeFromParent();
    if (o.sunLight) {
      o.sunLight.position.copy(sun).multiplyScalar(50).add(o.sunLight.target.position);
      const e = MathUtils.clamp((o.elevation ?? 25) / 40, 0, 1);
      o.sunLight.color.setHSL(0.08 + e * 0.04, 0.8 - e * 0.45, 0.6 + e * 0.3);
    }
  };
  update();
  return { sky, sun, update };
}

const SHADOW_SIZE: Record<QualityTier, number> = { low: 512, med: 1024, high: 2048 };

export function tuneShadows(light: DirectionalLight, game: Pick<Game, "quality" | "onQuality" | "renderer">, options: { radius?: number; softness?: number; bias?: number } = {}) {
  const radius = options.radius ?? 20;
  const fitDepth = () => {
    const cam = light.shadow.camera;
    const far = light.position.distanceTo(light.target.position) + radius * 3;
    if (Math.abs(cam.far - far) > 0.5) {
      cam.far = far;
      cam.updateProjectionMatrix();
    }
  };
  const apply = (tier: QualityTier) => {
    light.castShadow = true;
    const size = SHADOW_SIZE[tier];
    light.shadow.mapSize.set(size, size);
    light.shadow.map?.dispose();
    light.shadow.map = null;
    const cam = light.shadow.camera;
    cam.left = -radius;
    cam.right = radius;
    cam.top = radius;
    cam.bottom = -radius;
    cam.near = 0.5;
    fitDepth();
    cam.updateProjectionMatrix();
    light.shadow.radius = tier === "low" ? 1 : (options.softness ?? 3);
    light.shadow.blurSamples = tier === "high" ? 16 : 8;
    light.shadow.bias = options.bias ?? -0.0004;
    light.shadow.normalBias = 0.02;
  };
  apply(game.quality);
  game.onQuality(apply);
  const offset = new Vector3();
  const snap = new Vector3();
  return {
    follow(center: Vector3) {
      const texel = (radius * 2) / light.shadow.mapSize.x;
      snap.set(Math.round(center.x / texel) * texel, Math.round(center.y / texel) * texel, Math.round(center.z / texel) * texel);
      offset.copy(light.position).sub(light.target.position);
      light.target.position.copy(snap);
      light.position.copy(snap).add(offset);
      light.target.updateMatrixWorld();
      fitDepth();
    },
  };
}
