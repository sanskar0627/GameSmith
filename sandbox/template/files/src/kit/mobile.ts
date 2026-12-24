/**
 * Phones and tablets: touch controls, safe areas, orientation, pause on
 * background, audio unlock and a frame budget. Plain DOM + pointer events,
 * no dependencies, works the same on desktop (mouse) so one build runs
 * everywhere.
 *
 *   const device = setupMobile({ orientation: "landscape", renderer, onPause, onResume });
 *   const stick = new VirtualJoystick({ side: "left" });
 *   const jump = new TouchButton({ label: "A", onPress: () => player.jump() });
 *   onSwipe(window, (dir) => lane += dir === "left" ? -1 : dir === "right" ? 1 : 0);
 *   // each frame: device.frame(dt); move(stick.x, stick.y);
 */

export type Orientation = "portrait" | "landscape" | "both";
export type SwipeDirection = "left" | "right" | "up" | "down";

/** Minimal shape of a three.js WebGLRenderer, so this file doesn't import three. */
type RendererLike = { setPixelRatio(ratio: number): void; getPixelRatio(): number };

export type MobileOptions = {
  /** Orientation the game is designed for. "both" adapts to either. */
  orientation?: Orientation;
  /** three.js renderer: its pixel ratio is capped and lowered when frames run long. */
  renderer?: RendererLike;
  /** Highest device pixel ratio to render at (default 2; phones report up to 4). */
  maxPixelRatio?: number;
  /** Called when the tab or app goes to the background (and when the player rotates to the wrong way). */
  onPause?: () => void;
  onResume?: () => void;
};

export type MobileRuntime = {
  /** True on phones and tablets (coarse pointer, touch points). */
  readonly touch: boolean;
  /** True while the game should not advance (backgrounded or wrong orientation). */
  readonly paused: boolean;
  /** Safe area insets in CSS pixels (notch, home indicator, rounded corners). */
  safeArea(): { top: number; right: number; bottom: number; left: number };
  /** Call once per frame with the frame time in seconds: drives the adaptive pixel ratio. */
  frame(dt: number): void;
  dispose(): void;
};

const isBrowser = typeof window !== "undefined" && typeof document !== "undefined";

/** Phones and tablets, including iPads that report a desktop user agent. */
export function isTouchDevice(): boolean {
  if (!isBrowser) return false;
  return (
    (typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches) ||
    (navigator.maxTouchPoints ?? 0) > 0
  );
}

function css(target: HTMLElement, styles: Partial<CSSStyleDeclaration>) {
  Object.assign(target.style, styles);
}

/** Viewport that covers the notch and never zooms (pinch or double tap). */
function lockViewport() {
  let meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
  if (!meta) {
    meta = document.createElement("meta");
    meta.name = "viewport";
    document.head.appendChild(meta);
  }
  meta.content = "width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover";
  const style = document.createElement("style");
  style.dataset.gsMobile = "";
  style.textContent = `
    html, body { overscroll-behavior: none; -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; -webkit-tap-highlight-color: transparent; }
    canvas { touch-action: none; }
    .gs-touch-ui { position: fixed; z-index: 20; touch-action: none; -webkit-user-select: none; user-select: none; }
  `;
  document.head.appendChild(style);
  return style;
}

/**
 * iOS and Android only allow sound after a user gesture. Wraps AudioContext
 * so every context the game creates (now or later) is resumed on the first
 * touch, and resumed again after coming back from the background.
 */
const contexts = new Set<AudioContext>();
let audioPatched = false;
function trackAudioContexts() {
  if (audioPatched || typeof AudioContext === "undefined") return;
  audioPatched = true;
  const Native = AudioContext;
  const Tracked = class extends Native {
    constructor(options?: AudioContextOptions) {
      super(options);
      contexts.add(this);
    }
  };
  (window as unknown as { AudioContext: typeof AudioContext }).AudioContext = Tracked;
}
export function unlockAudio() {
  for (const ctx of contexts) if (ctx.state === "suspended") void ctx.resume();
}

function readSafeArea() {
  if (!isBrowser) return { top: 0, right: 0, bottom: 0, left: 0 };
  const probe = document.createElement("div");
  css(probe, {
    position: "fixed",
    visibility: "hidden",
    pointerEvents: "none",
    paddingTop: "env(safe-area-inset-top)",
    paddingRight: "env(safe-area-inset-right)",
    paddingBottom: "env(safe-area-inset-bottom)",
    paddingLeft: "env(safe-area-inset-left)",
  });
  document.body.appendChild(probe);
  const s = getComputedStyle(probe);
  const area = {
    top: parseFloat(s.paddingTop) || 0,
    right: parseFloat(s.paddingRight) || 0,
    bottom: parseFloat(s.paddingBottom) || 0,
    left: parseFloat(s.paddingLeft) || 0,
  };
  probe.remove();
  return area;
}

/** "Turn your phone" card, shown when a fixed-orientation game is held the other way. */
function rotateOverlay(orientation: "portrait" | "landscape") {
  const el = document.createElement("div");
  el.className = "gs-touch-ui";
  el.setAttribute("role", "status");
  css(el, {
    inset: "0",
    display: "none",
    zIndex: "100",
    alignItems: "center",
    justifyContent: "center",
    flexDirection: "column",
    gap: "16px",
    background: "rgba(8,8,14,0.92)",
    color: "#fff",
    font: "600 18px/1.4 system-ui, -apple-system, sans-serif",
    textAlign: "center",
    padding: "24px",
  });
  const icon = document.createElement("div");
  css(icon, {
    width: orientation === "landscape" ? "64px" : "40px",
    height: orientation === "landscape" ? "40px" : "64px",
    border: "3px solid currentColor",
    borderRadius: "8px",
  });
  const text = document.createElement("div");
  text.textContent = orientation === "landscape" ? "Turn your device sideways to play" : "Turn your device upright to play";
  el.append(icon, text);
  document.body.appendChild(el);
  return el;
}

export function setupMobile(options: MobileOptions = {}): MobileRuntime {
  const { orientation = "both", renderer, maxPixelRatio = 2, onPause, onResume } = options;
  const touch = isTouchDevice();
  if (!isBrowser) {
    return { touch, paused: false, safeArea: readSafeArea, frame: () => {}, dispose: () => {} };
  }

  const style = lockViewport();
  trackAudioContexts();
  const cleanups: (() => void)[] = [() => style.remove()];
  const on = <K extends keyof WindowEventMap>(type: K, fn: (e: WindowEventMap[K]) => void, opts?: AddEventListenerOptions) => {
    window.addEventListener(type, fn, opts);
    cleanups.push(() => window.removeEventListener(type, fn, opts));
  };

  // No long-press menus, pinch zoom or double-tap zoom over the game.
  on("contextmenu", (e) => e.preventDefault());
  const stopGesture = (e: Event) => e.preventDefault();
  document.addEventListener("gesturestart", stopGesture);
  document.addEventListener("dblclick", stopGesture);
  cleanups.push(() => {
    document.removeEventListener("gesturestart", stopGesture);
    document.removeEventListener("dblclick", stopGesture);
  });

  // Audio unlock on every gesture until a context is running (cheap no-op after).
  const unlock = () => unlockAudio();
  on("pointerdown", unlock, { passive: true });
  on("touchend", unlock, { passive: true });
  on("keydown", unlock);

  // Pause when hidden, wrong way up, or the window loses focus on desktop.
  let hidden = document.visibilityState === "hidden";
  let wrongWay = false;
  let wasPaused = hidden;
  const update = () => {
    const now = hidden || wrongWay;
    if (now === wasPaused) return;
    wasPaused = now;
    if (now) onPause?.();
    else {
      unlockAudio();
      onResume?.();
    }
  };
  const visibility = () => {
    hidden = document.visibilityState === "hidden";
    if (hidden) for (const ctx of contexts) if (ctx.state === "running") void ctx.suspend();
    else unlockAudio();
    update();
  };
  document.addEventListener("visibilitychange", visibility);
  on("pagehide", () => {
    hidden = true;
    update();
  });
  cleanups.push(() => document.removeEventListener("visibilitychange", visibility));

  if (orientation !== "both") {
    // Works in installed apps and fullscreen; browsers that refuse get the overlay.
    const lock = (screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> })?.lock;
    lock?.call(screen.orientation, orientation).catch(() => {});
    const overlay = rotateOverlay(orientation);
    const check = () => {
      const landscape = window.innerWidth > window.innerHeight;
      wrongWay = touch && (orientation === "landscape" ? !landscape : landscape);
      overlay.style.display = wrongWay ? "flex" : "none";
      update();
    };
    on("resize", check);
    on("orientationchange", check);
    check();
    cleanups.push(() => overlay.remove());
  }

  // Pixel ratio: capped, then lowered in steps while frames run slow (and raised again when there is room).
  const ceiling = Math.min(window.devicePixelRatio || 1, maxPixelRatio);
  let ratio = touch ? Math.min(ceiling, 2) : ceiling;
  renderer?.setPixelRatio(ratio);
  let sampleTime = 0;
  let sampleFrames = 0;

  let area = readSafeArea();
  on("resize", () => {
    area = readSafeArea();
  });

  return {
    touch,
    get paused() {
      return wasPaused;
    },
    safeArea: () => area,
    frame(dt: number) {
      if (!renderer || wasPaused || !(dt > 0) || dt > 0.5) return;
      sampleTime += dt;
      sampleFrames += 1;
      if (sampleTime < 2) return;
      const avg = sampleTime / sampleFrames;
      sampleTime = 0;
      sampleFrames = 0;
      // Below ~50 fps: render fewer pixels. Above ~58 fps with headroom: try more.
      if (avg > 1 / 50 && ratio > 1) ratio = Math.max(1, ratio - 0.25);
      else if (avg < 1 / 58 && ratio < ceiling) ratio = Math.min(ceiling, ratio + 0.25);
      else return;
      renderer.setPixelRatio(ratio);
    },
    dispose() {
      for (const fn of cleanups.splice(0)) fn();
    },
  };
}

/* --- Touch controls ------------------------------------------------------ */

export type JoystickOptions = {
  /** Which half of the screen starts the stick (it appears where the thumb lands). */
  side?: "left" | "right";
  /** Radius of the stick in CSS px (default 56). */
  radius?: number;
  /** Ignore tiny movements (0..1, default 0.12). */
  deadZone?: number;
  /** Show the stick on desktop too (default: touch devices only). */
  always?: boolean;
  color?: string;
};

/**
 * Floating thumbstick: touch anywhere on its half of the screen and drag.
 * Read x and y (-1..1, y down is positive, like screen space) every frame.
 */
export class VirtualJoystick {
  x = 0;
  y = 0;
  active = false;
  private pointer: number | null = null;
  private origin = { x: 0, y: 0 };
  private readonly base: HTMLDivElement;
  private readonly knob: HTMLDivElement;
  private readonly zone: HTMLDivElement;
  private readonly radius: number;
  private readonly deadZone: number;

  constructor(options: JoystickOptions = {}) {
    const { side = "left", radius = 56, deadZone = 0.12, always = false, color = "rgba(255,255,255,0.9)" } = options;
    this.radius = radius;
    this.deadZone = deadZone;
    this.zone = document.createElement("div");
    this.zone.className = "gs-touch-ui";
    css(this.zone, { top: "0", bottom: "0", width: "50%", [side]: "0", zIndex: "10" } as Partial<CSSStyleDeclaration>);
    this.base = document.createElement("div");
    css(this.base, {
      position: "absolute",
      width: `${radius * 2}px`,
      height: `${radius * 2}px`,
      marginLeft: `${-radius}px`,
      marginTop: `${-radius}px`,
      borderRadius: "50%",
      border: `2px solid ${color}`,
      opacity: "0.35",
      display: "none",
      pointerEvents: "none",
    });
    this.knob = document.createElement("div");
    const k = Math.round(radius * 0.8);
    css(this.knob, {
      position: "absolute",
      width: `${k}px`,
      height: `${k}px`,
      marginLeft: `${-k / 2}px`,
      marginTop: `${-k / 2}px`,
      borderRadius: "50%",
      background: color,
      opacity: "0.6",
      display: "none",
      pointerEvents: "none",
    });
    this.zone.append(this.base, this.knob);
    if (always || isTouchDevice()) document.body.appendChild(this.zone);
    this.zone.addEventListener("pointerdown", this.down);
    window.addEventListener("pointermove", this.move);
    window.addEventListener("pointerup", this.up);
    window.addEventListener("pointercancel", this.up);
  }

  private place(el: HTMLElement, x: number, y: number) {
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
  }

  private down = (e: PointerEvent) => {
    if (this.pointer !== null) return;
    e.preventDefault();
    this.pointer = e.pointerId;
    const rect = this.zone.getBoundingClientRect();
    this.origin = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    this.place(this.base, this.origin.x, this.origin.y);
    this.place(this.knob, this.origin.x, this.origin.y);
    this.base.style.display = this.knob.style.display = "block";
    this.active = true;
  };

  private move = (e: PointerEvent) => {
    if (e.pointerId !== this.pointer) return;
    const rect = this.zone.getBoundingClientRect();
    let dx = e.clientX - rect.left - this.origin.x;
    let dy = e.clientY - rect.top - this.origin.y;
    const length = Math.hypot(dx, dy);
    if (length > this.radius) {
      dx = (dx / length) * this.radius;
      dy = (dy / length) * this.radius;
    }
    this.place(this.knob, this.origin.x + dx, this.origin.y + dy);
    const nx = dx / this.radius;
    const ny = dy / this.radius;
    const magnitude = Math.hypot(nx, ny);
    if (magnitude < this.deadZone) {
      this.x = this.y = 0;
      return;
    }
    // Rescale so the dead zone edge is 0.
    const scale = (magnitude - this.deadZone) / (1 - this.deadZone) / magnitude;
    this.x = nx * scale;
    this.y = ny * scale;
  };

  private up = (e: PointerEvent) => {
    if (e.pointerId !== this.pointer) return;
    this.pointer = null;
    this.x = this.y = 0;
    this.active = false;
    this.base.style.display = this.knob.style.display = "none";
  };

  dispose() {
    this.zone.remove();
    window.removeEventListener("pointermove", this.move);
    window.removeEventListener("pointerup", this.up);
    window.removeEventListener("pointercancel", this.up);
  }
}

export type TouchButtonOptions = {
  label: string;
  onPress?: () => void;
  onRelease?: () => void;
  /** Corner it sits in, offset by the safe area (default bottom-right). */
  corner?: "bottom-right" | "bottom-left" | "top-right" | "top-left";
  /** Stack index from the corner (0, 1, 2...) so several buttons don't overlap. */
  slot?: number;
  /** Diameter in CSS px; 64 or more is comfortable for thumbs (min 48). */
  size?: number;
  always?: boolean;
  color?: string;
};

/** Big round on-screen button. `pressed` is true while held. */
export class TouchButton {
  pressed = false;
  readonly element: HTMLButtonElement;
  private pointer: number | null = null;

  constructor(private readonly options: TouchButtonOptions) {
    const { label, corner = "bottom-right", slot = 0, size = 72, always = false, color = "rgba(255,255,255,0.85)" } = options;
    const d = Math.max(48, size);
    const gap = 16;
    const along = `calc(${gap + slot * (d + gap)}px + env(safe-area-inset-${corner.endsWith("right") ? "right" : "left"}))`;
    const vertical = `calc(${gap * 1.5}px + env(safe-area-inset-${corner.startsWith("bottom") ? "bottom" : "top"}))`;
    const el = document.createElement("button");
    el.type = "button";
    el.className = "gs-touch-ui";
    el.textContent = label;
    el.setAttribute("aria-label", label);
    css(el, {
      width: `${d}px`,
      height: `${d}px`,
      borderRadius: "50%",
      border: `2px solid ${color}`,
      background: "rgba(0,0,0,0.25)",
      color,
      font: `700 ${Math.round(d * 0.3)}px/1 system-ui, -apple-system, sans-serif`,
      opacity: "0.8",
      padding: "0",
      [corner.startsWith("bottom") ? "bottom" : "top"]: vertical,
      [corner.endsWith("right") ? "right" : "left"]: along,
    } as Partial<CSSStyleDeclaration>);
    el.addEventListener("pointerdown", this.down);
    el.addEventListener("pointerup", this.up);
    el.addEventListener("pointercancel", this.up);
    el.addEventListener("pointerleave", this.up);
    this.element = el;
    if (always || isTouchDevice()) document.body.appendChild(el);
  }

  private down = (e: PointerEvent) => {
    e.preventDefault();
    if (this.pointer !== null) return;
    this.pointer = e.pointerId;
    this.element.setPointerCapture?.(e.pointerId);
    this.pressed = true;
    this.element.style.transform = "scale(0.92)";
    this.element.style.opacity = "1";
    this.options.onPress?.();
  };

  private up = (e: PointerEvent) => {
    if (e.pointerId !== this.pointer) return;
    this.pointer = null;
    this.pressed = false;
    this.element.style.transform = "";
    this.element.style.opacity = "0.8";
    this.options.onRelease?.();
  };

  dispose() {
    this.element.remove();
  }
}

/**
 * Swipes on any element (default: the window). Fires once per gesture with
 * the main direction. Pair with onTap for one-thumb games (runners, puzzles).
 */
export function onSwipe(
  target: Window | HTMLElement,
  handler: (direction: SwipeDirection) => void,
  { minDistance = 30, maxTime = 600 } = {},
): () => void {
  const starts = new Map<number, { x: number; y: number; t: number }>();
  const down = (e: Event) => {
    const p = e as PointerEvent;
    starts.set(p.pointerId, { x: p.clientX, y: p.clientY, t: performance.now() });
  };
  const up = (e: Event) => {
    const p = e as PointerEvent;
    const start = starts.get(p.pointerId);
    starts.delete(p.pointerId);
    if (!start || performance.now() - start.t > maxTime) return;
    const dx = p.clientX - start.x;
    const dy = p.clientY - start.y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < minDistance) return;
    handler(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : dy > 0 ? "down" : "up");
  };
  target.addEventListener("pointerdown", down);
  target.addEventListener("pointerup", up);
  return () => {
    target.removeEventListener("pointerdown", down);
    target.removeEventListener("pointerup", up);
  };
}

/** Quick taps (short, barely moving) with the tap position. */
export function onTap(
  target: Window | HTMLElement,
  handler: (point: { x: number; y: number }) => void,
  { maxDistance = 12, maxTime = 300 } = {},
): () => void {
  const starts = new Map<number, { x: number; y: number; t: number }>();
  const down = (e: Event) => {
    const p = e as PointerEvent;
    starts.set(p.pointerId, { x: p.clientX, y: p.clientY, t: performance.now() });
  };
  const up = (e: Event) => {
    const p = e as PointerEvent;
    const start = starts.get(p.pointerId);
    starts.delete(p.pointerId);
    if (!start || performance.now() - start.t > maxTime) return;
    if (Math.hypot(p.clientX - start.x, p.clientY - start.y) > maxDistance) return;
    handler({ x: p.clientX, y: p.clientY });
  };
  target.addEventListener("pointerdown", down);
  target.addEventListener("pointerup", up);
  return () => {
    target.removeEventListener("pointerdown", down);
    target.removeEventListener("pointerup", up);
  };
}

/**
 * A pause button in the top-right corner, clear of the notch. Every mobile
 * game needs one: there is no Escape key on a phone.
 */
export function pauseButton(onToggle: () => void, { always = true } = {}): HTMLButtonElement {
  const el = document.createElement("button");
  el.type = "button";
  el.className = "gs-touch-ui";
  el.setAttribute("aria-label", "Pause");
  el.textContent = "II";
  css(el, {
    top: "calc(12px + env(safe-area-inset-top))",
    right: "calc(12px + env(safe-area-inset-right))",
    width: "48px",
    height: "48px",
    borderRadius: "12px",
    border: "0",
    background: "rgba(0,0,0,0.35)",
    color: "#fff",
    font: "800 16px/1 system-ui, -apple-system, sans-serif",
    letterSpacing: "2px",
  });
  el.addEventListener("click", (e) => {
    e.stopPropagation();
    onToggle();
  });
  if (always || isTouchDevice()) document.body.appendChild(el);
  return el;
}

/**
 * HUD text size that stays readable from a 360px phone to a 4K monitor:
 * clamp(min, preferred vmin, max). Use for HUD font-size in CSS.
 */
export function hudFontSize(minPx = 14, maxPx = 28): string {
  return `clamp(${minPx}px, 3.2vmin, ${maxPx}px)`;
}

/** CSS padding that keeps HUD content out of the notch and home indicator. */
export function safePadding(extraPx = 12): string {
  return `calc(${extraPx}px + env(safe-area-inset-top)) calc(${extraPx}px + env(safe-area-inset-right)) calc(${extraPx}px + env(safe-area-inset-bottom)) calc(${extraPx}px + env(safe-area-inset-left))`;
}
