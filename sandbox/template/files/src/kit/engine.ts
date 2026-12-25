import { ACESFilmicToneMapping, Color, PCFShadowMap, PerspectiveCamera, Scene, SRGBColorSpace, Timer, WebGLRenderer } from "three";
import { portal } from "./portal";

import { attachInspector } from "./bridge";
import { trackOverrides } from "./objects";

export type GameOptions = {
  background?: string;
  fov?: number;
  near?: number;
  far?: number;
  maxPixelRatio?: number;
  antialias?: boolean;
  shadows?: boolean;
  maxDelta?: number;
  autoQuality?: boolean;
  quality?: QualityTier | "auto";
};

export type QualityTier = "low" | "med" | "high";

export function detectQuality(renderer?: WebGLRenderer): QualityTier {
  const forced = new URLSearchParams(location.search).get("quality");
  if (forced === "low" || forced === "med" || forced === "high") return forced;
  let gpu = "";
  try {
    const gl = renderer?.getContext();
    const info = gl?.getExtension("WEBGL_debug_renderer_info");
    gpu = String((info && gl?.getParameter(info.UNMASKED_RENDERER_WEBGL)) ?? "");
  } catch {
    gpu = "";
  }
  if (/swiftshader|llvmpipe|software|basic render/i.test(gpu)) return "low";
  const touch = matchMedia("(pointer: coarse)").matches;
  const cores = navigator.hardwareConcurrency || 4;
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8;
  if (touch) return cores >= 8 && memory >= 6 && Math.min(screen.width, screen.height) >= 700 ? "med" : "low";
  return cores >= 8 && memory >= 8 ? "high" : "med";
}

export type UpdateFn = (dt: number, elapsed: number) => void;

export type Telemetry = {
  fps: number;
  frames: number;
  state: string;
  score: number;
  pixelRatio: number;
  quality: QualityTier;
  data: Record<string, number | string | boolean>;
};

declare global {
  interface Window {
    __gamesmith?: Telemetry;
  }
}

export function telemetry(): Telemetry {
  window.__gamesmith ??= { fps: 0, frames: 0, state: "boot", score: 0, pixelRatio: 1, quality: "med", data: {} };
  return window.__gamesmith;
}

export type Game = {
  renderer: WebGLRenderer;
  scene: Scene;
  camera: PerspectiveCamera;
  timer: Timer;
  onUpdate(fn: UpdateFn): () => void;
  setRender(fn: (dt: number) => void): void;
  onResize(fn: (width: number, height: number) => void): () => void;
  paused: boolean;
  timeScale: number;
  rawDelta: number;
  quality: QualityTier;
  setQuality(tier: QualityTier): void;
  onQuality(fn: (tier: QualityTier) => void): () => void;
  start(): void;
  stop(): void;
  width: number;
  height: number;
  setPixelRatio(ratio: number): void;
};

export function createGame(options: GameOptions = {}): Game {
  const maxRatio = options.maxPixelRatio ?? 2;
  const renderer = new WebGLRenderer({ antialias: options.antialias ?? true, powerPreference: "high-performance" });
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxRatio));
  renderer.setSize(window.innerWidth, window.innerHeight);
  if (options.shadows !== false) {
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFShadowMap;
  }
  renderer.domElement.style.display = "block";
  renderer.domElement.style.touchAction = "none";
  document.body.appendChild(renderer.domElement);

  const scene = new Scene();
  if (options.background) scene.background = new Color(options.background);
  const camera = new PerspectiveCamera(options.fov ?? 55, window.innerWidth / window.innerHeight, options.near ?? 0.1, options.far ?? 500);

  const updates = new Set<UpdateFn>();
  const resizers = new Set<(w: number, h: number) => void>();
  const timer = new Timer();
  const maxDelta = options.maxDelta ?? 0.05;
  const stats = telemetry();
  let draw: (dt: number) => void = () => renderer.render(scene, camera);

  let ratio = renderer.getPixelRatio();
  stats.pixelRatio = ratio;
  const qualityFns = new Set<(tier: QualityTier) => void>();
  const initialQuality = !options.quality || options.quality === "auto" ? detectQuality(renderer) : options.quality;
  const pinned = typeof location !== "undefined" && /^(low|med|high)$/.test(new URLSearchParams(location.search).get("quality") ?? "");
  stats.quality = initialQuality;
  const game: Game = {
    renderer,
    scene,
    camera,
    timer,
    paused: false,
    timeScale: 1,
    rawDelta: 0,
    quality: initialQuality,
    setQuality(tier) {
      if (tier === game.quality) return;
      game.quality = tier;
      stats.quality = tier;
      qualityFns.forEach((fn) => fn(tier));
    },
    onQuality(fn) {
      qualityFns.add(fn);
      return () => qualityFns.delete(fn);
    },
    width: window.innerWidth,
    height: window.innerHeight,
    onUpdate(fn) {
      updates.add(fn);
      return () => updates.delete(fn);
    },
    setRender(fn) {
      draw = fn;
    },
    onResize(fn) {
      resizers.add(fn);
      return () => resizers.delete(fn);
    },
    setPixelRatio(next) {
      ratio = Math.max(0.5, Math.min(maxRatio, next));
      renderer.setPixelRatio(ratio);
      renderer.setSize(game.width, game.height);
      stats.pixelRatio = ratio;
      resizers.forEach((fn) => fn(game.width, game.height));
    },
    start() {
      renderer.setAnimationLoop(frame);
    },
    stop() {
      renderer.setAnimationLoop(null);
    },
  };

  const resize = () => {
    game.width = window.innerWidth;
    game.height = window.innerHeight;
    camera.aspect = game.width / Math.max(1, game.height);
    camera.updateProjectionMatrix();
    renderer.setSize(game.width, game.height);
    resizers.forEach((fn) => fn(game.width, game.height));
  };
  window.addEventListener("resize", resize);

  trackOverrides(scene);
  if (import.meta.env.DEV) {
    attachInspector({
      scene,
      camera,
      canvas: renderer.domElement,
      setPaused(paused) {
        const was = game.paused;
        game.paused = paused;
        return was;
      },
    });
  }

  let windowTime = 0;
  let windowFrames = 0;
  let slowWindows = 0;
  const intervals: number[] = [];
  const costs: number[] = [];
  const frame = (time: number) => {
    const began = performance.now();
    timer.update(time);
    const raw = timer.getDelta();
    game.rawDelta = Math.min(raw, maxDelta);
    const dt = game.rawDelta * game.timeScale;
    stats.frames++;
    windowTime += raw;
    windowFrames++;
    if (raw > 0 && raw < 1) intervals.push(raw * 1000);
    if (windowTime >= 2) {
      const avg = windowTime / windowFrames;
      stats.fps = Math.round(1 / avg);
      publishFrameStats(stats, intervals, costs);
      if (options.autoQuality !== false && !pinned) {
        slowWindows = avg > 1 / 40 ? slowWindows + 1 : 0;
        if (slowWindows >= 1 && ratio > 0.75) {
          game.setPixelRatio(ratio - 0.25);
          slowWindows = 0;
        } else if (slowWindows >= 2 && game.quality !== "low") {
          game.setQuality(game.quality === "high" ? "med" : "low");
          slowWindows = 0;
        }
      }
      windowTime = 0;
      windowFrames = 0;
    }
    if (!game.paused) for (const fn of updates) fn(dt, timer.getElapsed());
    draw(dt);
    costs.push(performance.now() - began);
  };

  let pausedByPortal = false;
  portal.on("pause", () => {
    if (game.paused) return;
    game.paused = true;
    pausedByPortal = true;
  });
  portal.on("resume", () => {
    if (!pausedByPortal) return;
    game.paused = false;
    pausedByPortal = false;
  });

  return game;
}

function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]!;
}

function publishFrameStats(stats: Telemetry, intervals: number[], costs: number[]) {
  const frames = [...intervals].sort((a, b) => a - b);
  const cpu = [...costs].sort((a, b) => a - b);
  const round = (v: number) => Math.round(v * 10) / 10;
  stats.data.frameMs = round(percentile(frames, 0.5));
  stats.data.frameP95 = round(percentile(frames, 0.95));
  stats.data.cpuMs = round(percentile(cpu, 0.5));
  stats.data.cpuP95 = round(percentile(cpu, 0.95));
  intervals.length = 0;
  costs.length = 0;
}

export function fixedStep(step: (h: number) => void, hz = 60, maxSteps = 5) {
  const h = 1 / hz;
  let acc = 0;
  return (dt: number) => {
    acc = Math.min(acc + dt, h * maxSteps);
    while (acc >= h) {
      step(h);
      acc -= h;
    }
    return acc / h;
  };
}
