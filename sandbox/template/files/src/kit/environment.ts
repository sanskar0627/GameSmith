import {
  AdditiveBlending,
  BackSide,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  Mesh,
  MeshStandardMaterial,
  NormalBlending,
  PlaneGeometry,
  PMREMGenerator,
  Points,
  RepeatWrapping,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  SRGBColorSpace,
  Vector3,
  type Camera,
  type Object3D,
  type WebGLRenderer,
  type WebGLRenderTarget,
} from "three";

import { telemetry, type QualityTier } from "./engine";

export type GradientSkyOptions = {
  top: string;
  horizon: string;
  bottom: string;
  sun?: string;
  sunDirection?: [number, number, number];
  sunSize?: number;
  clouds?: number;
  cloudColor?: string;
  stars?: number;
  envIntensity?: number;
  environment?: boolean;
  radius?: number;
};

export type GradientSky = {
  mesh: Mesh;
  sunDirection: Vector3;
  update(options: Partial<GradientSkyOptions>): void;
  follow(position: Vector3, elapsed?: number): void;
};

const SKY_VERTEX = `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww;
}`;

const SKY_FRAGMENT = `
uniform vec3 uTop; uniform vec3 uHorizon; uniform vec3 uBottom; uniform vec3 uSun; uniform vec3 uSunDir; uniform vec3 uCloud;
uniform float uSunSize; uniform float uClouds; uniform float uStars; uniform float uTime;
varying vec3 vDir;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) { float v = 0.0; float a = 0.5; for (int i = 0; i < 4; i++) { v += a * noise(p); p *= 2.03; a *= 0.5; } return v; }
float starField(vec3 d, float scale) {
  vec2 uv = vec2(atan(d.z, d.x) * 0.95, asin(clamp(d.y, -1.0, 1.0))) * scale;
  vec2 cell = floor(uv);
  vec2 f = fract(uv) - 0.5;
  float r = hash(cell);
  vec2 offset = vec2(hash(cell + 3.1), hash(cell + 7.7)) - 0.5;
  float dist = length(f - offset * 0.7);
  float size = 0.05 + 0.08 * hash(cell + 1.3);
  float twinkle = 0.65 + 0.35 * sin(uTime * (1.0 + r * 3.0) + r * 40.0);
  return step(0.82, r) * smoothstep(size, 0.0, dist) * twinkle;
}
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 col = h > 0.0 ? mix(uHorizon, uTop, pow(clamp(h, 0.0, 1.0), 0.55)) : mix(uHorizon, uBottom, clamp(-h * 4.0, 0.0, 1.0));
  if (uStars > 0.0 && h > -0.02) {
    float s = starField(d, 90.0) + starField(d, 160.0) * 0.6;
    col += vec3(s) * uStars * smoothstep(-0.02, 0.25, h);
  }
  float s = max(dot(d, normalize(uSunDir)), 0.0);
  col += uSun * (smoothstep(1.0 - uSunSize, 1.0 - uSunSize * 0.6, s) * 1.6 + pow(s, 48.0) * 0.5 + pow(s, 6.0) * 0.12);
  if (uClouds > 0.0 && h > 0.0) {
    vec2 uv = d.xz / (h + 0.12) * 1.4 + vec2(uTime * 0.004, 0.0);
    float c = smoothstep(0.52, 0.85, fbm(uv * 1.6)) * uClouds * smoothstep(0.0, 0.18, h);
    col = mix(col, mix(uCloud, uSun, 0.25), c * 0.85);
  }
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;

function skyMaterial(o: GradientSkyOptions) {
  return new ShaderMaterial({
    vertexShader: SKY_VERTEX,
    fragmentShader: SKY_FRAGMENT,
    side: BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTop: { value: new Color(o.top) },
      uHorizon: { value: new Color(o.horizon) },
      uBottom: { value: new Color(o.bottom) },
      uSun: { value: new Color(o.sun ?? "#fff1c4") },
      uSunDir: { value: new Vector3(...(o.sunDirection ?? [0.45, 0.6, -0.65])).normalize() },
      uSunSize: { value: o.sunSize ?? 0.035 },
      uClouds: { value: o.clouds ?? 0 },
      uCloud: { value: new Color(o.cloudColor ?? "#ffffff") },
      uStars: { value: o.stars ?? 0 },
      uTime: { value: 0 },
    },
  });
}

function applySky(material: ShaderMaterial, o: GradientSkyOptions) {
  const u = material.uniforms;
  u.uTop!.value.set(o.top);
  u.uHorizon!.value.set(o.horizon);
  u.uBottom!.value.set(o.bottom);
  u.uSun!.value.set(o.sun ?? "#fff1c4");
  u.uSunDir!.value.set(...(o.sunDirection ?? [0.45, 0.6, -0.65])).normalize();
  u.uSunSize!.value = o.sunSize ?? 0.035;
  u.uClouds!.value = o.clouds ?? 0;
  u.uCloud!.value.set(o.cloudColor ?? "#ffffff");
  u.uStars!.value = o.stars ?? 0;
}

export function addGradientSky(game: { renderer: WebGLRenderer; scene: Scene; camera: { far: number } }, options: GradientSkyOptions): GradientSky {
  let current: GradientSkyOptions = { ...options };
  const radius = options.radius ?? Math.max(50, game.camera.far * 0.9);
  const material = skyMaterial(current);
  const mesh = new Mesh(new SphereGeometry(radius, 32, 16), material);
  mesh.name = "sky";
  mesh.renderOrder = -1;
  mesh.frustumCulled = false;
  game.scene.add(mesh);
  game.scene.background = null;

  const pmrem = new PMREMGenerator(game.renderer);
  const envScene = new Scene();
  const envMaterial = skyMaterial({ ...current, stars: 0, clouds: 0 });
  envScene.add(new Mesh(new SphereGeometry(10, 24, 12), envMaterial));
  let env: WebGLRenderTarget | null = null;
  const bakeEnvironment = () => {
    if (current.environment === false) return;
    applySky(envMaterial, { ...current, stars: 0, clouds: 0 });
    env?.dispose();
    env = pmrem.fromScene(envScene, 0, 0.1, 100);
    game.scene.environment = env.texture;
    game.scene.environmentIntensity = current.envIntensity ?? 0.35;
  };
  bakeEnvironment();

  const sunDirection = material.uniforms.uSunDir!.value as Vector3;
  return {
    mesh,
    sunDirection,
    update(next) {
      current = { ...current, ...next };
      applySky(material, current);
      bakeEnvironment();
    },
    follow(position, elapsed) {
      mesh.position.copy(position);
      if (elapsed !== undefined) material.uniforms.uTime!.value = elapsed;
    },
  };
}

export type WeatherKind = "none" | "snow" | "rain" | "embers" | "ash" | "leaves" | "sparks" | "bubbles" | "dust" | "fireflies" | "petals";

export type WeatherOptions = {
  kind: WeatherKind;
  density?: number;
  color?: string;
  colors?: string[];
  size?: number;
  area?: number;
  height?: number;
  wind?: number;
};

export type Weather = {
  readonly points: Points;
  readonly kind: WeatherKind;
  readonly count: number;
  set(options: WeatherOptions): void;
  update(dt: number, center?: Vector3): void;
  dispose(): void;
};

type KindProfile = {
  max: number;
  velocity: [number, number, number];
  sway: number;
  size: number;
  shape: number;
  additive: boolean;
  opacity: number;
  colors: string[];
};

const PROFILES: Record<Exclude<WeatherKind, "none">, KindProfile> = {
  snow: { max: 2600, velocity: [0.4, -2.2, 0], sway: 0.9, size: 0.16, shape: 0, additive: false, opacity: 0.95, colors: ["#ffffff", "#e6f2ff"] },
  rain: { max: 3200, velocity: [0.6, -22, 0], sway: 0, size: 0.5, shape: 1, additive: false, opacity: 0.55, colors: ["#cfe3ff", "#9fbfe6"] },
  embers: { max: 1400, velocity: [0.3, 2.6, 0], sway: 1.2, size: 0.13, shape: 4, additive: true, opacity: 1, colors: ["#ffb03a", "#ff5a1a"] },
  ash: { max: 1600, velocity: [0.5, -0.9, 0], sway: 1.1, size: 0.12, shape: 0, additive: false, opacity: 0.8, colors: ["#8a8580", "#4a4440"] },
  leaves: { max: 900, velocity: [1.1, -1.6, 0], sway: 1.6, size: 0.34, shape: 2, additive: false, opacity: 1, colors: ["#e0702a", "#c9361f", "#f2b33d"] },
  petals: { max: 900, velocity: [0.9, -1.1, 0], sway: 1.5, size: 0.24, shape: 2, additive: false, opacity: 1, colors: ["#ffc2dc", "#ff8fbf"] },
  sparks: { max: 900, velocity: [0, 1.4, 0], sway: 2.2, size: 0.12, shape: 4, additive: true, opacity: 1, colors: ["#7ff6ff", "#ff5cf0"] },
  bubbles: { max: 1100, velocity: [0, 1.8, 0], sway: 0.7, size: 0.26, shape: 3, additive: false, opacity: 0.85, colors: ["#dff8ff", "#9be7ff"] },
  dust: { max: 1300, velocity: [1.6, 0.05, 0], sway: 0.6, size: 0.11, shape: 0, additive: false, opacity: 0.55, colors: ["#f1d7a6", "#d9b47a"] },
  fireflies: { max: 500, velocity: [0, 0.15, 0], sway: 1.4, size: 0.2, shape: 4, additive: true, opacity: 1, colors: ["#e8ff7a", "#a8ff5a"] },
};

const QUALITY_SHARE: Record<QualityTier, number> = { low: 0.4, med: 0.7, high: 1 };

const WEATHER_VERTEX = `
attribute vec4 seed;
uniform float uTime; uniform vec3 uCenter; uniform vec3 uBox; uniform vec3 uVelocity; uniform float uSway;
uniform float uSize; uniform float uScale;
varying float vSeed; varying float vFade; varying float vSpin;
void main() {
  vec3 base = seed.xyz * uBox + uVelocity * uTime * (0.75 + seed.w * 0.5);
  base.x += sin(uTime * (0.6 + seed.w) + seed.w * 31.0) * uSway;
  base.z += cos(uTime * (0.5 + seed.y) + seed.x * 17.0) * uSway;
  vec3 local = mod(base - uCenter, uBox) - uBox * 0.5;
  vec3 world = uCenter + local;
  vec4 mv = modelViewMatrix * vec4(world, 1.0);
  float edge = 1.0 - smoothstep(0.38, 0.5, max(abs(local.x) / uBox.x, max(abs(local.y) / uBox.y, abs(local.z) / uBox.z)));
  float near = smoothstep(0.6, 2.2, -mv.z);
  vFade = edge * near;
  vSeed = seed.w;
  vSpin = seed.w * 6.2831 + uTime * (seed.x - 0.5) * 4.0;
  gl_PointSize = clamp(uSize * (0.7 + seed.w * 0.6) * uScale / max(0.1, -mv.z), 1.0, 64.0);
  gl_Position = projectionMatrix * mv;
}`;

const WEATHER_FRAGMENT = `
uniform vec3 uColorA; uniform vec3 uColorB; uniform vec3 uColorC; uniform float uShape; uniform float uOpacity; uniform float uTime;
varying float vSeed; varying float vFade; varying float vSpin;
void main() {
  vec2 p = gl_PointCoord - 0.5;
  float alpha = 0.0;
  vec3 col = mix(uColorA, uColorB, fract(vSeed * 7.31));
  if (uShape < 0.5) {
    alpha = smoothstep(0.5, 0.15, length(p));
  } else if (uShape < 1.5) {
    alpha = (1.0 - smoothstep(0.02, 0.07, abs(p.x))) * (1.0 - smoothstep(0.3, 0.5, abs(p.y)));
  } else if (uShape < 2.5) {
    float c = cos(vSpin); float s = sin(vSpin);
    vec2 q = vec2(c * p.x - s * p.y, s * p.x + c * p.y);
    alpha = 1.0 - smoothstep(0.9, 1.0, length(q * vec2(2.3, 4.2)));
    col = fract(vSeed * 13.7) > 0.66 ? uColorC : col;
    col *= 0.85 + 0.3 * q.x;
  } else if (uShape < 3.5) {
    float r = length(p);
    alpha = smoothstep(0.32, 0.42, r) * (1.0 - smoothstep(0.44, 0.5, r)) + (1.0 - smoothstep(0.0, 0.08, length(p - vec2(-0.14, 0.14)))) * 0.9;
  } else {
    float r = length(p);
    alpha = pow(max(0.0, 1.0 - r * 2.0), 1.6);
    alpha *= 0.6 + 0.4 * sin(uTime * (6.0 + vSeed * 9.0) + vSeed * 50.0);
  }
  alpha *= uOpacity * vFade;
  if (alpha < 0.01) discard;
  gl_FragColor = vec4(col, alpha);
}`;

export function createWeather(scene: Object3D, camera: Camera, options: WeatherOptions, quality: QualityTier = "high"): Weather {
  const geometry = new BufferGeometry();
  const material = new ShaderMaterial({
    vertexShader: WEATHER_VERTEX,
    fragmentShader: WEATHER_FRAGMENT,
    transparent: true,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTime: { value: 0 },
      uCenter: { value: new Vector3() },
      uBox: { value: new Vector3(40, 24, 40) },
      uVelocity: { value: new Vector3() },
      uSway: { value: 0 },
      uSize: { value: 0.2 },
      uScale: { value: 400 },
      uColorA: { value: new Color() },
      uColorB: { value: new Color() },
      uColorC: { value: new Color() },
      uShape: { value: 0 },
      uOpacity: { value: 1 },
    },
  });
  const points = new Points(geometry, material);
  points.name = "weather";
  points.frustumCulled = false;
  points.renderOrder = 5;
  scene.add(points);
  const center = new Vector3();
  let kind: WeatherKind = "none";
  let count = 0;
  let time = 0;

  const set = (o: WeatherOptions) => {
    kind = o.kind;
    if (o.kind === "none" || (o.density ?? 0.6) <= 0) {
      count = 0;
      points.visible = false;
      geometry.setDrawRange(0, 0);
    } else {
      const profile = PROFILES[o.kind];
      const density = Math.min(1, Math.max(0, o.density ?? 0.6));
      count = Math.max(1, Math.round(profile.max * density * QUALITY_SHARE[quality]));
      const seeds = new Float32Array(count * 4);
      for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();
      geometry.setAttribute("seed", new BufferAttribute(seeds, 4));
      geometry.setAttribute("position", new BufferAttribute(new Float32Array(count * 3), 3));
      geometry.setDrawRange(0, count);
      const area = o.area ?? 40;
      const height = o.height ?? 24;
      const u = material.uniforms;
      u.uBox!.value.set(area, height, area);
      const wind = o.wind ?? 0;
      u.uVelocity!.value.set(profile.velocity[0] + wind, profile.velocity[1], profile.velocity[2]);
      u.uSway!.value = profile.sway;
      u.uSize!.value = o.size ?? profile.size;
      u.uShape!.value = profile.shape;
      u.uOpacity!.value = profile.opacity;
      const palette = o.colors?.length ? o.colors : o.color ? [o.color, new Color(o.color).offsetHSL(0, 0, -0.12).getStyle()] : profile.colors;
      u.uColorA!.value.set(palette[0]!);
      u.uColorB!.value.set(palette[1] ?? palette[0]!);
      u.uColorC!.value.set(palette[2] ?? palette[1] ?? palette[0]!);
      material.blending = profile.additive ? AdditiveBlending : NormalBlending;
      material.needsUpdate = true;
      points.visible = true;
    }
    const data = telemetry().data;
    data.weather = kind;
    data.weatherCount = count;
  };
  set(options);

  return {
    points,
    get kind() {
      return kind;
    },
    get count() {
      return count;
    },
    set,
    update(dt, at) {
      time += dt;
      const u = material.uniforms;
      u.uTime!.value = time;
      center.copy(at ?? camera.position);
      u.uCenter!.value.copy(center);
      const h = typeof window === "undefined" ? 800 : window.innerHeight;
      u.uScale!.value = h * 0.9;
    },
    dispose() {
      points.removeFromParent();
      geometry.dispose();
      material.dispose();
    },
  };
}

export type GroundPattern = "plain" | "water" | "grass" | "snow" | "sand" | "dunes" | "rock" | "cracks" | "lava" | "grid" | "seabed" | "moon" | "leaves" | "tiles" | "jungle";

export type GroundLook = {
  pattern: GroundPattern;
  color: string;
  detail: string;
  glow?: string;
  glowIntensity?: number;
};

export type GroundTextures = { map: CanvasTexture; emissiveMap: CanvasTexture | null };

function seeded(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function texture(canvas: HTMLCanvasElement, repeat: number) {
  const t = new CanvasTexture(canvas);
  t.colorSpace = SRGBColorSpace;
  t.wrapS = t.wrapT = RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = 4;
  return t;
}

function blobs(g: CanvasRenderingContext2D, size: number, colors: Color[], count: number, min: number, max: number, rand: () => number, alpha = 1) {
  g.globalAlpha = alpha;
  for (let i = 0; i < count; i++) {
    const c = colors[Math.floor(rand() * colors.length)]!.clone().offsetHSL(0, 0, (rand() - 0.5) * 0.08);
    g.fillStyle = `#${c.getHexString()}`;
    const r = min + rand() * (max - min);
    const x = rand() * size;
    const y = rand() * size;
    for (const [dx, dy] of [[0, 0], [size, 0], [-size, 0], [0, size], [0, -size]]) {
      g.beginPath();
      g.arc(x + dx!, y + dy!, r, 0, Math.PI * 2);
      g.fill();
    }
  }
  g.globalAlpha = 1;
}

function cracks(g: CanvasRenderingContext2D, size: number, color: string, width: number, count: number, rand: () => number) {
  g.strokeStyle = color;
  g.lineCap = "round";
  g.lineJoin = "round";
  for (let i = 0; i < count; i++) {
    let x = rand() * size;
    let y = rand() * size;
    let angle = rand() * Math.PI * 2;
    g.lineWidth = width * (0.5 + rand());
    g.beginPath();
    g.moveTo(x, y);
    const steps = 6 + Math.floor(rand() * 10);
    for (let k = 0; k < steps; k++) {
      angle += (rand() - 0.5) * 1.2;
      x += Math.cos(angle) * size * 0.04;
      y += Math.sin(angle) * size * 0.04;
      g.lineTo(x, y);
    }
    g.stroke();
  }
}

export function makeGroundTextures(look: GroundLook, repeat = 1, seed = 7): GroundTextures {
  const size = 512;
  const make = () => {
    const c = document.createElement("canvas");
    c.width = c.height = size;
    return { c, g: c.getContext("2d")! };
  };
  const rand = seeded(seed);
  const base = new Color(look.color);
  const detail = new Color(look.detail);
  const glow = new Color(look.glow ?? look.detail);
  const { c, g } = make();
  g.fillStyle = `#${base.getHexString()}`;
  g.fillRect(0, 0, size, size);
  let emissive: { c: HTMLCanvasElement; g: CanvasRenderingContext2D } | null = null;
  const glowCanvas = () => {
    emissive ??= make();
    emissive.g.fillStyle = "#000000";
    emissive.g.fillRect(0, 0, size, size);
    return emissive;
  };
  const mid = base.clone().lerp(detail, 0.5);
  switch (look.pattern) {
    case "plain":
      blobs(g, size, [base, mid], 900, 2, 6, rand, 0.35);
      break;
    case "water": {
      blobs(g, size, [base, mid], 500, 10, 30, rand, 0.25);
      g.strokeStyle = `#${base.clone().lerp(new Color("#ffffff"), 0.35).getHexString()}`;
      g.globalAlpha = 0.35;
      g.lineWidth = 2;
      for (let i = 0; i < 90; i++) {
        const x = rand() * size;
        const y = rand() * size;
        g.beginPath();
        g.ellipse(x, y, 8 + rand() * 22, 2 + rand() * 4, 0, 0, Math.PI * 2);
        g.stroke();
      }
      g.globalAlpha = 1;
      break;
    }
    case "grass":
    case "jungle":
      blobs(g, size, [base, detail, mid], 2600, 1.5, 5, rand, 0.8);
      blobs(g, size, [detail], 120, 10, 26, rand, 0.25);
      if (look.pattern === "jungle") blobs(g, size, [detail.clone().multiplyScalar(0.7)], 60, 18, 40, rand, 0.3);
      break;
    case "snow":
      blobs(g, size, [base, detail], 700, 6, 22, rand, 0.35);
      blobs(g, size, [new Color("#ffffff")], 600, 1, 2.5, rand, 0.8);
      break;
    case "sand":
      blobs(g, size, [base, detail, mid], 3200, 1, 3.5, rand, 0.6);
      break;
    case "dunes": {
      for (let y = 0; y < size; y += 2) {
        const t = 0.5 + 0.5 * Math.sin((y / size) * Math.PI * 12 + Math.sin((y / size) * Math.PI * 4) * 2);
        g.fillStyle = `#${base.clone().lerp(detail, t * 0.55).getHexString()}`;
        g.fillRect(0, y, size, 2);
      }
      blobs(g, size, [base, detail], 2000, 0.8, 2.4, rand, 0.4);
      break;
    }
    case "rock":
      blobs(g, size, [base, detail, mid], 260, 10, 34, rand, 0.55);
      cracks(g, size, `#${detail.clone().multiplyScalar(0.6).getHexString()}`, 1.5, 40, rand);
      break;
    case "cracks": {
      blobs(g, size, [base, detail, mid], 300, 8, 30, rand, 0.5);
      const e = glowCanvas();
      const crackRand = seeded(seed + 11);
      cracks(g, size, `#${glow.getHexString()}`, 4, 34, crackRand);
      cracks(e.g, size, `#${glow.getHexString()}`, 4, 34, seeded(seed + 11));
      break;
    }
    case "lava": {
      g.fillStyle = `#${glow.getHexString()}`;
      g.fillRect(0, 0, size, size);
      const e = glowCanvas();
      e.g.fillStyle = `#${glow.getHexString()}`;
      e.g.fillRect(0, 0, size, size);
      const crust = [base, detail, mid];
      const crustRand = seeded(seed + 5);
      blobs(g, size, crust, 70, 14, 42, crustRand, 1);
      blobs(e.g, size, [new Color("#000000")], 70, 14, 42, seeded(seed + 5), 1);
      blobs(g, size, [glow.clone().offsetHSL(0.03, 0, 0.1)], 400, 1, 3, rand, 0.7);
      break;
    }
    case "grid": {
      blobs(g, size, [base, mid], 400, 4, 14, rand, 0.25);
      const e = glowCanvas();
      for (const ctx of [g, e.g]) {
        ctx.strokeStyle = `#${glow.getHexString()}`;
        ctx.lineWidth = 3;
        for (let k = 0; k <= 8; k++) {
          const p = (k / 8) * size;
          ctx.beginPath();
          ctx.moveTo(p, 0);
          ctx.lineTo(p, size);
          ctx.moveTo(0, p);
          ctx.lineTo(size, p);
          ctx.stroke();
        }
      }
      break;
    }
    case "seabed": {
      blobs(g, size, [base, detail, mid], 2600, 1, 3.5, rand, 0.6);
      const e = glowCanvas();
      for (const ctx of [g, e.g]) {
        ctx.strokeStyle = `#${glow.getHexString()}`;
        ctx.globalAlpha = ctx === g ? 0.25 : 0.5;
        ctx.lineWidth = 2;
        const r2 = seeded(seed + 3);
        for (let i = 0; i < 70; i++) {
          ctx.beginPath();
          const x = r2() * size;
          const y = r2() * size;
          ctx.ellipse(x, y, 10 + r2() * 26, 7 + r2() * 18, r2() * Math.PI, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }
      break;
    }
    case "moon": {
      blobs(g, size, [base, mid], 1400, 1, 4, rand, 0.5);
      for (let i = 0; i < 26; i++) {
        const x = rand() * size;
        const y = rand() * size;
        const r = 6 + rand() * 30;
        g.fillStyle = `#${detail.getHexString()}`;
        g.beginPath();
        g.arc(x, y, r, 0, Math.PI * 2);
        g.fill();
        g.strokeStyle = `#${base.clone().offsetHSL(0, 0, 0.12).getHexString()}`;
        g.lineWidth = Math.max(1.5, r * 0.18);
        g.beginPath();
        g.arc(x, y, r, Math.PI * 0.9, Math.PI * 1.9);
        g.stroke();
      }
      break;
    }
    case "leaves":
      blobs(g, size, [base, mid], 1800, 1.5, 4, rand, 0.6);
      blobs(g, size, [detail, glow, detail.clone().offsetHSL(0.03, 0, 0.05)], 700, 2.5, 6, rand, 0.95);
      break;
    case "tiles": {
      blobs(g, size, [base, mid], 1200, 1, 3, rand, 0.4);
      g.strokeStyle = `#${detail.getHexString()}`;
      g.lineWidth = 3;
      for (let k = 0; k <= 4; k++) {
        const p = (k / 4) * size;
        g.beginPath();
        g.moveTo(p, 0);
        g.lineTo(p, size);
        g.moveTo(0, p);
        g.lineTo(size, p);
        g.stroke();
      }
      if (look.glow) {
        const e = glowCanvas();
        e.g.strokeStyle = `#${glow.getHexString()}`;
        e.g.lineWidth = 2;
        for (let k = 0; k <= 4; k++) {
          const p = (k / 4) * size;
          e.g.beginPath();
          e.g.moveTo(p, 0);
          e.g.lineTo(p, size);
          e.g.stroke();
        }
      }
      break;
    }
  }
  const resolved = emissive as { c: HTMLCanvasElement } | null;
  return { map: texture(c, repeat), emissiveMap: resolved ? texture(resolved.c, repeat) : null };
}

export function groundMaterial(look: GroundLook, repeat = 1, seed = 7): MeshStandardMaterial {
  const { map, emissiveMap } = makeGroundTextures(look, repeat, seed);
  const roughness = look.pattern === "water" ? 0.3 : look.pattern === "lava" ? 0.6 : 0.95;
  const material = new MeshStandardMaterial({ map, roughness, metalness: 0 });
  if (emissiveMap) {
    material.emissiveMap = emissiveMap;
    material.emissive = new Color("#ffffff");
    material.emissiveIntensity = look.glowIntensity ?? 1;
  }
  return material;
}

export type Ground = { mesh: Mesh; follow(position: Vector3): void };

export function createGround(scene: Object3D, look: GroundLook, options: { size?: number; tile?: number; y?: number; seed?: number } = {}): Ground {
  const size = options.size ?? 2400;
  const tile = options.tile ?? 24;
  const material = groundMaterial(look, size / tile, options.seed ?? 7);
  const mesh = new Mesh(new PlaneGeometry(size, size), material);
  mesh.name = "ground";
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = options.y ?? -0.02;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  scene.add(mesh);
  return {
    mesh,
    follow(position) {
      mesh.position.x = Math.round(position.x / tile) * tile;
      mesh.position.z = Math.round(position.z / tile) * tile;
    },
  };
}
