import { ACESFilmicToneMapping, Color, PCFShadowMap, PerspectiveCamera, Scene, SRGBColorSpace, Timer, WebGLRenderer } from "three";
import { portal } from "./portal";

import { attachInspector } from "./bridge";
import { trackOverrides } from "./objects";

/**
 * The game loop and renderer, set up the way every game needs it:
 * full-window canvas, resize handling, pixel ratio cap, dt clamp, and a
 * performance guard that lowers resolution when frames get slow.
 *
 *   const game = createGame({ background: "#120424" });
 *   game.onUpdate((dt, t) => { ...move things... });
 *   game.start();
 *
 * It also publishes `window.__gamesmith` (fps, state, score) so the
 * GameSmith playtester can check the game is alive and reacting.
 */

export type GameOptions = {
  background?: string;
  fov?: number;
  near?: number;
  far?: number;
  /** Upper bound for devicePixelRatio (default 2). */
  maxPixelRatio?: number;
  antialias?: boolean;
  shadows?: boolean;
  /** Largest dt passed to updates, in seconds (default 0.05). */
  maxDelta?: number;
  /** Lower pixel ratio, then the quality tier, automatically when frames are slow (default true). */
  autoQuality?: boolean;
  /** Starting quality tier (default "auto": detected from the device; `?quality=low|med|high` in the URL wins). */
  quality?: QualityTier | "auto";
};

/** Rendering quality tier. RenderPipeline, shadows and effects read it; auto quality only lowers it. */
export type QualityTier = "low" | "med" | "high";

/** Best-guess tier for this device: phones and software GL get "low", big desktops "high". */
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
  /** Free-form values a game wants the playtester to see. */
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
  /** Runs every frame with the clamped dt (seconds) and elapsed time. */
  onUpdate(fn: UpdateFn): () => void;
  /** Replace the final draw (for post-processing). Default: renderer.render(scene, camera). */
  setRender(fn: (dt: number) => void): void;
  onResize(fn: (width: number, height: number) => void): () => void;
  /** Pause updates (rendering continues so overlays stay visible). */
  paused: boolean;
  /** Multiplies dt (slow motion: 0.3, normal: 1). */
  timeScale: number;
  /** Last frame's real (unscaled, clamped) dt in seconds. */
  rawDelta: number;
  /** Current quality tier (see QualityTier). */
  quality: QualityTier;
  setQuality(tier: QualityTier): void;
  /** Called when the tier changes (auto quality or setQuality). Returns an unsubscribe. */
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
    renderer.shadowMap.type = PCFShadowMap; // soft via light.shadow.radius (PCFSoft was removed in r18x)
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

  // Performance guard: average frame time over ~2 s windows.
  let windowTime = 0;
  let windowFrames = 0;
  let slowWindows = 0;
  const frame = (time: number) => {
    timer.update(time);
    const raw = timer.getDelta();
    game.rawDelta = Math.min(raw, maxDelta);
    const dt = game.rawDelta * game.timeScale;
    stats.frames++;
    windowTime += raw;
    windowFrames++;
    if (windowTime >= 2) {
      const avg = windowTime / windowFrames;
      stats.fps = Math.round(1 / avg);
      if (options.autoQuality !== false) {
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

/** Fixed-timestep accumulator for physics: calls step(h) as often as needed. */
export function fixedStep(step: (h: number) => void, hz = 60, maxSteps = 5) {
  const h = 1 / hz;
  let acc = 0;
  return (dt: number) => {
    acc = Math.min(acc + dt, h * maxSteps);
    while (acc >= h) {
      step(h);
      acc -= h;
    }
    return acc / h; // interpolation alpha
  };
}
