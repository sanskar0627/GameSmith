import { telemetry } from "./engine";

/**
 * HTML heads-up display over the canvas. Crisp text at any size, cheap to
 * update, easy to style per game.
 *
 *   const hud = new Hud({ font: "'Courier New', monospace", color: "#19e3ff" });
 *   const score = hud.stat("score", "Score", 0);
 *   const health = hud.bar("health", "#ff2fd6");
 *   score.set(120); health.set(0.6); hud.toast("Wave 2!");
 *   hud.controls(["WASD move", "Click shoot"]);  // fades after a few seconds
 */
export type HudTheme = { font?: string; color?: string; accent?: string; shadow?: string; panel?: string };

export class Hud {
  readonly root: HTMLDivElement;
  private readonly left: HTMLDivElement;
  private readonly right: HTMLDivElement;
  private readonly center: HTMLDivElement;

  constructor(private readonly theme: HudTheme = {}) {
    this.root = document.createElement("div");
    this.root.className = "gs-hud";
    this.root.style.cssText = `position:fixed;inset:0;pointer-events:none;z-index:10;font-family:${theme.font ?? "system-ui, sans-serif"};color:${theme.color ?? "#fff"};text-shadow:${theme.shadow ?? "0 2px 6px rgba(0,0,0,.45)"}`;
    // Corners are shared with ui.chip() (same ids), so chips and stats stack instead of overlapping.
    const corner = (css: string, id?: string) => {
      const existing = id ? (document.getElementById(id) as HTMLDivElement | null) : null;
      if (existing) return existing;
      const el = document.createElement("div");
      if (id) el.id = id;
      el.style.cssText = `position:absolute;display:flex;flex-direction:column;gap:8px;${css}`;
      this.root.appendChild(el);
      return el;
    };
    this.left = corner("left:max(16px,env(safe-area-inset-left));top:max(16px,env(safe-area-inset-top));align-items:flex-start", "gs-corner-left");
    this.right = corner("right:max(16px,env(safe-area-inset-right));top:max(16px,env(safe-area-inset-top));align-items:flex-end", "gs-corner-right");
    this.center = corner("left:50%;top:22%;transform:translateX(-50%);align-items:center");
    const style = document.createElement("style");
    style.textContent = "@keyframes gs-toast{0%{opacity:0;transform:translateY(12px) scale(.9)}15%{opacity:1;transform:none}80%{opacity:1}100%{opacity:0;transform:translateY(-10px)}}";
    this.root.appendChild(style);
    document.body.appendChild(this.root);
  }

  /** A labelled number. Returns a setter. `score` also feeds the playtester. */
  stat(id: string, label: string, initial: number | string = 0, side: "left" | "right" = "left") {
    const el = document.createElement("div");
    el.dataset.hud = id;
    el.className = "gs-hud-stat";
    el.style.cssText = `font-size:clamp(14px,2.2vw,20px);font-weight:700;letter-spacing:.04em;padding:6px 12px;border-radius:10px;background:${this.theme.panel ?? "rgba(0,0,0,.25)"}`;
    (side === "left" ? this.left : this.right).appendChild(el);
    const set = (value: number | string) => {
      el.textContent = `${label} ${value}`;
      if (id === "score" && typeof value === "number") telemetry().score = value;
      telemetry().data[id] = value;
    };
    set(initial);
    return { set, el };
  }

  /** A 0..1 bar (health, boost, progress). */
  bar(id: string, color = this.theme.accent ?? "#ffd23f", width = 180, side: "left" | "right" = "left") {
    const outer = document.createElement("div");
    outer.dataset.hud = id;
    outer.className = "gs-hud-bar";
    outer.style.cssText = `width:${width}px;height:12px;border-radius:6px;background:rgba(0,0,0,.35);overflow:hidden;box-shadow:0 0 0 2px rgba(255,255,255,.25)`;
    const inner = document.createElement("div");
    inner.className = "gs-hud-fill";
    inner.style.cssText = `height:100%;width:100%;background:${color};transition:width .15s ease-out`;
    outer.appendChild(inner);
    (side === "left" ? this.left : this.right).appendChild(outer);
    return {
      set: (v: number) => {
        const k = Math.max(0, Math.min(1, v));
        inner.style.width = `${k * 100}%`;
        telemetry().data[id] = Math.round(k * 100) / 100;
      },
      el: outer,
    };
  }

  /** Big centred message that fades out. */
  toast(text: string, seconds = 1.6) {
    const el = document.createElement("div");
    el.textContent = text;
    el.className = "gs-toast";
    el.style.cssText = `font-size:clamp(22px,5vw,44px);font-weight:900;color:${this.theme.accent ?? "#ffd23f"};animation:gs-toast ${seconds}s ease-out forwards`;
    this.center.appendChild(el);
    setTimeout(() => el.remove(), seconds * 1000);
  }

  /** Controls hint at the bottom, fades after `seconds`. */
  controls(lines: string[], seconds = 6) {
    const el = document.createElement("div");
    el.className = "gs-hud-controls";
    el.style.cssText = "position:absolute;left:50%;bottom:22px;transform:translateX(-50%);font-size:14px;opacity:.85;transition:opacity 1s;white-space:nowrap;padding:6px 14px;border-radius:999px;background:rgba(0,0,0,.3)";
    el.textContent = lines.join("   ·   ");
    this.root.appendChild(el);
    setTimeout(() => (el.style.opacity = "0"), seconds * 1000);
    setTimeout(() => el.remove(), seconds * 1000 + 1200);
  }
}
