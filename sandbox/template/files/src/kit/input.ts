import { Vector2 } from "three";

/**
 * One input manager for keyboard, pointer, touch and gamepad.
 *
 *   const input = new Input({ touch: { stick: true, buttons: ["jump"] } });
 *   input.bind("jump", ["Space", "KeyW", "ArrowUp"], { gamepad: [0] });
 *   game.onUpdate(() => {
 *     const move = input.stick();        // Vector2, x right, y up, length <= 1
 *     if (input.pressed("jump")) jump(); // true for one frame
 *     input.endFrame();                  // call once, at the END of each frame
 *   });
 *
 * Keys use KeyboardEvent.code ("KeyA", "Space", "ArrowLeft", "ShiftLeft").
 * On touch devices an on-screen stick and buttons appear (opt in with `touch`).
 */

export type TouchLayout = {
  /** Left-side virtual stick (feeds stick()). */
  stick?: boolean;
  /** Right-side buttons, by action name. */
  buttons?: string[];
  /** Force showing touch controls even with a mouse (testing). */
  force?: boolean;
};

type Binding = { keys: string[]; buttons: number[]; touch: boolean };

const DEFAULT_BINDINGS: Record<string, string[]> = {
  left: ["KeyA", "ArrowLeft"],
  right: ["KeyD", "ArrowRight"],
  up: ["KeyW", "ArrowUp"],
  down: ["KeyS", "ArrowDown"],
  action: ["Space", "Enter"],
  pause: ["Escape", "KeyP"],
  restart: ["KeyR"],
};

export class Input {
  private down = new Set<string>();
  private justDown = new Set<string>();
  private justUp = new Set<string>();
  private bindings = new Map<string, Binding>();
  private touchActions = new Map<string, boolean>();
  private touchPressed = new Set<string>();
  private touchStick = new Vector2();
  private gamepadPrev: boolean[] = [];
  private swipe: "left" | "right" | "up" | "down" | null = null;
  private swipeStart: { x: number; y: number; t: number } | null = null;
  readonly pointer = { ndc: new Vector2(), x: 0, y: 0, down: false, pressed: false, released: false, wheel: 0 };
  readonly touchUI: HTMLElement | null = null;

  constructor(options: { touch?: TouchLayout; target?: HTMLElement | Window } = {}) {
    for (const [action, keys] of Object.entries(DEFAULT_BINDINGS)) this.bind(action, keys);
    const target = options.target ?? window;
    window.addEventListener("keydown", (e) => {
      if (["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.code)) e.preventDefault();
      if (!e.repeat) this.justDown.add(e.code);
      this.down.add(e.code);
    });
    window.addEventListener("keyup", (e) => {
      this.down.delete(e.code);
      this.justUp.add(e.code);
    });
    window.addEventListener("blur", () => this.down.clear());
    const t = target as HTMLElement;
    t.addEventListener("pointermove", (e: Event) => this.move(e as PointerEvent));
    t.addEventListener("pointerdown", (e: Event) => {
      const p = e as PointerEvent;
      this.move(p);
      this.pointer.down = true;
      this.pointer.pressed = true;
      this.swipeStart = { x: p.clientX, y: p.clientY, t: performance.now() };
    });
    window.addEventListener("pointerup", (e) => {
      this.pointer.down = false;
      this.pointer.released = true;
      const s = this.swipeStart;
      if (s && performance.now() - s.t < 450) {
        const dx = e.clientX - s.x;
        const dy = e.clientY - s.y;
        if (Math.max(Math.abs(dx), Math.abs(dy)) > 40) {
          this.swipe = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : dy > 0 ? "down" : "up";
        }
      }
      this.swipeStart = null;
    });
    t.addEventListener("wheel", (e: Event) => (this.pointer.wheel += Math.sign((e as WheelEvent).deltaY)), { passive: true });
    t.addEventListener("contextmenu", (e: Event) => e.preventDefault());
    if (options.touch) this.touchUI = this.buildTouch(options.touch);
  }

  private move(e: PointerEvent) {
    this.pointer.x = e.clientX;
    this.pointer.y = e.clientY;
    this.pointer.ndc.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
  }

  /** Maps an action to keys (KeyboardEvent.code) and gamepad buttons (standard mapping). */
  bind(action: string, keys: string[], options: { gamepad?: number[] } = {}) {
    this.bindings.set(action, { keys, buttons: options.gamepad ?? [], touch: false });
    return this;
  }

  /** Raw key state by code. */
  key(code: string): boolean {
    return this.down.has(code);
  }

  held(action: string): boolean {
    const b = this.bindings.get(action);
    if (!b) return this.down.has(action);
    return b.keys.some((k) => this.down.has(k)) || b.buttons.some((i) => this.gamepadButton(i)) || !!this.touchActions.get(action);
  }

  /** True only on the frame the action started. */
  pressed(action: string): boolean {
    const b = this.bindings.get(action);
    if (!b) return this.justDown.has(action);
    return (
      b.keys.some((k) => this.justDown.has(k)) ||
      b.buttons.some((i) => this.gamepadButton(i) && !this.gamepadPrev[i]) ||
      this.touchPressed.has(action)
    );
  }

  released(action: string): boolean {
    const b = this.bindings.get(action);
    return b ? b.keys.some((k) => this.justUp.has(k)) : this.justUp.has(action);
  }

  /** Any key, click or tap this frame (for "press anything to start"). */
  anyPressed(): boolean {
    return this.justDown.size > 0 || this.pointer.pressed || this.touchPressed.size > 0;
  }

  /** -1..1 on one axis from two actions. */
  axis(negative: string, positive: string): number {
    return (this.held(positive) ? 1 : 0) - (this.held(negative) ? 1 : 0);
  }

  /** Movement vector from WASD/arrows, gamepad left stick, or the touch stick. Length <= 1. */
  stick(out = new Vector2()): Vector2 {
    out.set(this.axis("left", "right"), this.axis("down", "up"));
    const pad = this.gamepad();
    if (pad) {
      const [x = 0, y = 0] = pad.axes;
      if (Math.hypot(x, y) > 0.2) out.set(x, -y);
    }
    if (this.touchStick.lengthSq() > 0.01) out.copy(this.touchStick);
    if (out.lengthSq() > 1) out.normalize();
    return out;
  }

  /** Last swipe direction this frame (touch or mouse drag), or null. */
  swiped(): "left" | "right" | "up" | "down" | null {
    return this.swipe;
  }

  private gamepad(): Gamepad | null {
    const pads = typeof navigator.getGamepads === "function" ? navigator.getGamepads() : [];
    return pads.find((p): p is Gamepad => !!p) ?? null;
  }

  private gamepadButton(index: number): boolean {
    return !!this.gamepad()?.buttons[index]?.pressed;
  }

  /** Call once at the end of every frame. */
  endFrame() {
    this.justDown.clear();
    this.justUp.clear();
    this.touchPressed.clear();
    this.pointer.pressed = false;
    this.pointer.released = false;
    this.pointer.wheel = 0;
    this.swipe = null;
    const pad = this.gamepad();
    this.gamepadPrev = pad ? pad.buttons.map((b) => b.pressed) : [];
  }

  private buildTouch(layout: TouchLayout): HTMLElement | null {
    const coarse = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
    if (!coarse && !layout.force) return null;
    const root = document.createElement("div");
    root.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:20;user-select:none;-webkit-user-select:none";
    document.body.appendChild(root);

    if (layout.stick) {
      const base = document.createElement("div");
      base.style.cssText =
        "position:absolute;left:28px;bottom:28px;width:132px;height:132px;border-radius:50%;background:rgba(255,255,255,.12);border:2px solid rgba(255,255,255,.35);pointer-events:auto;touch-action:none";
      const knob = document.createElement("div");
      knob.style.cssText =
        "position:absolute;left:41px;top:41px;width:50px;height:50px;border-radius:50%;background:rgba(255,255,255,.55)";
      base.appendChild(knob);
      root.appendChild(base);
      let id: number | null = null;
      const update = (e: PointerEvent) => {
        const r = base.getBoundingClientRect();
        const dx = (e.clientX - (r.left + r.width / 2)) / (r.width / 2);
        const dy = (e.clientY - (r.top + r.height / 2)) / (r.height / 2);
        this.touchStick.set(dx, -dy);
        if (this.touchStick.lengthSq() > 1) this.touchStick.normalize();
        knob.style.transform = `translate(${this.touchStick.x * 40}px, ${-this.touchStick.y * 40}px)`;
      };
      base.addEventListener("pointerdown", (e) => {
        id = e.pointerId;
        base.setPointerCapture(e.pointerId);
        update(e);
      });
      base.addEventListener("pointermove", (e) => e.pointerId === id && update(e));
      const end = () => {
        id = null;
        this.touchStick.set(0, 0);
        knob.style.transform = "";
      };
      base.addEventListener("pointerup", end);
      base.addEventListener("pointercancel", end);
    }

    (layout.buttons ?? []).forEach((action, i) => {
      const button = document.createElement("div");
      button.textContent = action.slice(0, 5).toUpperCase();
      button.style.cssText = `position:absolute;right:${28 + (i % 2) * 92}px;bottom:${28 + Math.floor(i / 2) * 92 + (i % 2) * 40}px;width:76px;height:76px;border-radius:50%;background:rgba(255,255,255,.18);border:2px solid rgba(255,255,255,.4);color:#fff;font:600 12px system-ui;display:grid;place-items:center;pointer-events:auto;touch-action:none`;
      button.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        this.touchActions.set(action, true);
        this.touchPressed.add(action);
      });
      const up = () => this.touchActions.set(action, false);
      button.addEventListener("pointerup", up);
      button.addEventListener("pointercancel", up);
      button.addEventListener("pointerleave", up);
      root.appendChild(button);
    });
    return root;
  }
}
