import { Vector3, type Camera } from "three";

/**
 * Menus and HUD that look designed, not like default HTML: themes with
 * system font stacks, weights, tracking, glass/solid panels, pressable
 * buttons, SVG icons, keyboard-navigable menus, and floating damage/score
 * text. ui.theme() also restyles the kit's Hud and GameFlow screens.
 *
 *   const theme = ui.theme("arcade", { accent: "#ffcf3a" });
 *   const hud = new Hud(theme.hud);
 *   const flow = new GameFlow(input, { title: "Sky Rush", theme: theme.flow });
 *   const coins = ui.chip("coin", 0);  coins.set(12);
 *   ui.menu({ title: "Paused", items: [{ label: "Resume", icon: "play", onSelect: resume }] });
 *   const pops = new FloatingText(game.camera);  pops.pop("+50", enemy.position, { crit: true });
 */

export type UiTheme = {
  /** Body font stack (system fonts only). */
  font: string;
  /** Headline font stack. */
  display: string;
  color: string;
  muted: string;
  accent: string;
  /** Text colour on accent buttons. */
  onAccent: string;
  panel: string;
  border: string;
  radius: string;
  /** Panel shadow. */
  shadow: string;
  textShadow: string;
  /** Backdrop blur in px (glass). */
  blur: number;
  weight: number;
  titleWeight: number;
  /** Letter-spacing for headings, e.g. "0.04em". */
  tracking: string;
  uppercase: boolean;
  /** Outline around headline letters (chunky arcade look), e.g. "3px #1a1030" or "". */
  stroke: string;
};

const ROUNDED = `ui-rounded, "SF Pro Rounded", "Avenir Next Rounded", "Nunito", "Trebuchet MS", system-ui, sans-serif`;
const SANS = `system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif`;
const CHUNKY = `"Arial Black", "Arial Rounded MT Bold", Impact, "Helvetica Neue", system-ui, sans-serif`;
const MONO = `ui-monospace, "SF Mono", "JetBrains Mono", Menlo, Consolas, "Courier New", monospace`;
const SERIF = `"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, "Times New Roman", serif`;
const CONDENSED = `"Avenir Next Condensed", "Arial Narrow", "Roboto Condensed", "Helvetica Neue", system-ui, sans-serif`;

export const UI_THEMES = {
  /** Bold mobile-arcade: chunky outlined titles, thick bordered panels, bright accent buttons. */
  arcade: { font: ROUNDED, display: CHUNKY, color: "#ffffff", muted: "rgba(255,255,255,.72)", accent: "#ffc53d", onAccent: "#2a1606", panel: "linear-gradient(180deg, rgba(40,22,84,.92), rgba(22,12,50,.92))", border: "3px solid rgba(255,255,255,.14)", radius: "22px", shadow: "0 10px 0 rgba(0,0,0,.28), 0 24px 50px rgba(0,0,0,.35)", textShadow: "0 3px 0 rgba(0,0,0,.35)", blur: 0, weight: 800, titleWeight: 900, tracking: "0.02em", uppercase: true, stroke: "4px #1b0f3a" },
  /** Modern frosted glass: clean sans, thin borders, soft depth. */
  glass: { font: SANS, display: SANS, color: "#f7f8ff", muted: "rgba(240,244,255,.7)", accent: "#7cf0ff", onAccent: "#06222a", panel: "rgba(255,255,255,.10)", border: "1px solid rgba(255,255,255,.22)", radius: "20px", shadow: "0 20px 60px rgba(0,0,0,.35), inset 0 1px 0 rgba(255,255,255,.25)", textShadow: "0 1px 12px rgba(0,0,0,.3)", blur: 18, weight: 600, titleWeight: 800, tracking: "-0.01em", uppercase: false, stroke: "" },
  /** Synthwave neon: mono type, glowing edges, deep panels. */
  neon: { font: MONO, display: CONDENSED, color: "#e9fbff", muted: "rgba(200,240,255,.65)", accent: "#ff3df2", onAccent: "#1a0020", panel: "rgba(8,4,26,.78)", border: "1px solid rgba(95,247,255,.55)", radius: "6px", shadow: "0 0 0 1px rgba(255,61,242,.25), 0 0 28px rgba(95,247,255,.25), inset 0 0 24px rgba(95,247,255,.08)", textShadow: "0 0 8px rgba(95,247,255,.85), 0 0 22px rgba(255,61,242,.45)", blur: 6, weight: 600, titleWeight: 800, tracking: "0.12em", uppercase: true, stroke: "" },
  /** Storybook: warm parchment panels, serif type, ink text. */
  storybook: { font: SERIF, display: SERIF, color: "#3b2715", muted: "rgba(59,39,21,.7)", accent: "#c2462e", onAccent: "#fff7ea", panel: "linear-gradient(180deg, #fbf2de, #f1e0bd)", border: "2px solid #c9a978", radius: "14px", shadow: "0 2px 0 #b8935e, 0 18px 40px rgba(40,20,0,.35)", textShadow: "none", blur: 0, weight: 600, titleWeight: 700, tracking: "0.01em", uppercase: false, stroke: "" },
  /** Minimal: quiet, airy, tracked caps (puzzles, zen games). */
  minimal: { font: SANS, display: SANS, color: "#ffffff", muted: "rgba(255,255,255,.6)", accent: "#ffffff", onAccent: "#111111", panel: "rgba(10,10,14,.55)", border: "1px solid rgba(255,255,255,.12)", radius: "12px", shadow: "0 10px 40px rgba(0,0,0,.25)", textShadow: "none", blur: 10, weight: 500, titleWeight: 300, tracking: "0.18em", uppercase: true, stroke: "" },
  /** Candy: rounded, pastel, bouncy (casual, kids, cosy). */
  candy: { font: ROUNDED, display: ROUNDED, color: "#4a2a5e", muted: "rgba(74,42,94,.7)", accent: "#ff5fa2", onAccent: "#ffffff", panel: "linear-gradient(180deg, #fff7fd, #ffe3f3)", border: "3px solid #ffffff", radius: "28px", shadow: "0 8px 0 #f3a6cf, 0 22px 40px rgba(120,30,90,.25)", textShadow: "none", blur: 0, weight: 700, titleWeight: 900, tracking: "0.01em", uppercase: false, stroke: "" },
} satisfies Record<string, UiTheme>;

export type IconName = keyof typeof ICONS;

// 24x24 glyphs. "f:" = filled, otherwise stroked.
const ICONS = {
  play: "f:M7 4.5v15l13-7.5z",
  pause: "f:M6.5 5h4v14h-4zM13.5 5h4v14h-4z",
  restart: "M4.5 12a7.5 7.5 0 1 0 2.2-5.3M4.5 4.5v4.5H9",
  home: "M3.5 11 12 3.8l8.5 7.2M6 9.5V20h12V9.5M10 20v-5h4v5",
  settings: "M12 8.6a3.4 3.4 0 1 0 0 6.8 3.4 3.4 0 0 0 0-6.8zM12 2.8v2.6M12 18.6v2.6M2.8 12h2.6M18.6 12h2.6M5.5 5.5l1.8 1.8M16.7 16.7l1.8 1.8M5.5 18.5l1.8-1.8M16.7 7.3l1.8-1.8",
  sound: "M4 9.5h3.5L12 5.5v13l-4.5-4H4zM15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11",
  mute: "M4 9.5h3.5L12 5.5v13l-4.5-4H4zM16 9.5l5 5M21 9.5l-5 5",
  heart: "f:M12 20.3s-7.6-4.6-9.3-9.4C1.5 7.3 3.8 4 7.1 4c2 0 3.6 1.1 4.9 3 1.3-1.9 2.9-3 4.9-3 3.3 0 5.6 3.3 4.4 6.9-1.7 4.8-9.3 9.4-9.3 9.4z",
  star: "f:M12 2.6l2.9 6 6.5.8-4.8 4.5 1.2 6.5L12 17.2l-5.8 3.2 1.2-6.5-4.8-4.5 6.5-.8z",
  coin: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v10M9.5 9.2h3.8a1.6 1.6 0 0 1 0 3.2h-2.6a1.6 1.6 0 0 0 0 3.2h3.8",
  gem: "M6.5 3.5h11l4 5.2L12 20.8 2.5 8.7zM2.5 8.7h19M9.3 3.5 8 8.7l4 12 4-12-1.3-5.2",
  trophy: "M7 3.5h10v5.5a5 5 0 0 1-10 0zM7 5.5H4v1.8A3.7 3.7 0 0 0 7.6 11M17 5.5h3v1.8a3.7 3.7 0 0 1-3.6 3.7M12 14v3.2M8 20.5h8M9.5 17.2h5v3.3h-5z",
  lock: "M5.5 10.5h13v10h-13zM8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3",
  bolt: "f:M13.2 2 4.8 13.4h6.1L10 22l8.4-11.4h-6.1z",
  shield: "M12 3l7.5 2.8v5.6c0 4.6-3.2 8.2-7.5 9.4-4.3-1.2-7.5-4.8-7.5-9.4V5.8z",
  timer: "M12 5.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15zM12 9.5V13l2.4 2.2M9.5 2.5h5",
  close: "M6 6l12 12M18 6 6 18",
  check: "M4.5 12.5l5 5L20 7",
  left: "M15 5l-7 7 7 7",
  right: "M9 5l7 7-7 7",
  flag: "M5.5 21V3.8M5.5 4h11l-2.2 4.2 2.2 4.3h-11",
  crown: "f:M3 7.5l4.6 4.2L12 4.5l4.4 7.2L21 7.5l-2 11.5H5z",
  skull: "M12 3a8 8 0 0 0-5 14.2V20h10v-2.8A8 8 0 0 0 12 3zM9 11.5h.01M15 11.5h.01M10.5 20v-2M13.5 20v-2",
  plus: "M12 5v14M5 12h14",
  users: "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20a6.5 6.5 0 0 1 13 0M16 4.3a3.5 3.5 0 0 1 0 6.4M18.5 20a6.5 6.5 0 0 0-3-5.5",
} as const;

let active: UiTheme = UI_THEMES.glass;
let styleEl: HTMLStyleElement | null = null;

function css(t: UiTheme): string {
  const caps = t.uppercase ? "uppercase" : "none";
  const stroke = t.stroke ? `-webkit-text-stroke:${t.stroke};paint-order:stroke fill;` : "";
  const blur = t.blur ? `backdrop-filter:blur(${t.blur}px) saturate(1.3);-webkit-backdrop-filter:blur(${t.blur}px) saturate(1.3);` : "";
  return `
:root{--gs-font:${t.font};--gs-display:${t.display};--gs-color:${t.color};--gs-muted:${t.muted};--gs-accent:${t.accent};--gs-on-accent:${t.onAccent};--gs-panel:${t.panel};--gs-radius:${t.radius}}
.gs-panel,.gs-flow-panel{background:var(--gs-panel)!important;border:${t.border};border-radius:var(--gs-radius)!important;box-shadow:${t.shadow};${blur}color:var(--gs-color)}
.gs-flow,.gs-hud,.gs-ui{font-family:var(--gs-font)!important;color:var(--gs-color)!important;-webkit-font-smoothing:antialiased}
.gs-flow-panel{padding:clamp(22px,4vw,40px) clamp(24px,5vw,52px)!important;animation:gs-rise .45s cubic-bezier(.2,.9,.3,1.25) both}
.gs-title,.gs-flow-title{font-family:var(--gs-display)!important;font-weight:${t.titleWeight}!important;letter-spacing:${t.tracking}!important;text-transform:${caps};text-shadow:${t.textShadow};${stroke}line-height:1.02!important;text-wrap:balance}
.gs-flow-title{font-size:clamp(34px,8vw,72px)!important}
.gs-flow-body{color:var(--gs-muted);font-weight:${Math.max(400, t.weight - 200)};font-size:clamp(14px,2.4vw,18px)!important;line-height:1.55!important;margin-top:14px!important}
.gs-flow-hint{display:inline-block;margin-top:22px!important;padding:12px 26px;border-radius:999px;background:var(--gs-accent);color:var(--gs-on-accent)!important;font-weight:${t.weight}!important;letter-spacing:.06em;text-transform:uppercase;font-size:clamp(12px,2vw,15px)!important;box-shadow:0 4px 0 rgba(0,0,0,.25),0 10px 24px rgba(0,0,0,.25);animation:gs-pulse 1.6s ease-in-out infinite!important;text-shadow:none}
.gs-hud-stat{font-family:var(--gs-display)!important;font-weight:${t.weight}!important;letter-spacing:.03em!important;background:var(--gs-panel)!important;border:${t.border};border-radius:999px!important;padding:7px 16px!important;box-shadow:${t.shadow.split("),")[0]})!important;${blur}text-shadow:${t.textShadow}!important;font-variant-numeric:tabular-nums}
.gs-hud-bar{height:14px!important;border-radius:999px!important;background:rgba(0,0,0,.35)!important;box-shadow:inset 0 2px 4px rgba(0,0,0,.35),0 0 0 2px rgba(255,255,255,.18)!important}
.gs-hud-fill{border-radius:999px;background-image:linear-gradient(180deg,rgba(255,255,255,.45),rgba(255,255,255,0) 55%)!important}
.gs-toast{font-family:var(--gs-display)!important;font-weight:${t.titleWeight}!important;letter-spacing:${t.tracking};text-transform:${caps};${stroke}text-shadow:${t.textShadow}!important;color:var(--gs-accent)!important}
.gs-hud-controls{background:var(--gs-panel)!important;${blur}color:var(--gs-muted);font-weight:${t.weight};letter-spacing:.04em}
.gs-btn{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;gap:.55em;min-height:48px;padding:12px 26px;border-radius:999px;cursor:pointer;pointer-events:auto;font-family:var(--gs-display);font-weight:${t.weight};font-size:clamp(15px,2.2vw,18px);letter-spacing:.04em;text-transform:${caps};background:var(--gs-accent);color:var(--gs-on-accent);box-shadow:0 5px 0 rgba(0,0,0,.28),0 12px 24px rgba(0,0,0,.22);transition:transform .12s ease,box-shadow .12s ease,filter .12s;-webkit-tap-highlight-color:transparent;user-select:none}
.gs-btn:hover,.gs-btn.is-focused{transform:translateY(-2px);filter:brightness(1.08)}
.gs-btn:active{transform:translateY(3px);box-shadow:0 2px 0 rgba(0,0,0,.28),0 6px 12px rgba(0,0,0,.2)}
.gs-btn:focus-visible,.gs-btn.is-focused{outline:3px solid color-mix(in srgb,var(--gs-accent) 55%,white);outline-offset:3px}
.gs-btn.ghost{background:transparent;color:var(--gs-color);box-shadow:inset 0 0 0 2px color-mix(in srgb,var(--gs-color) 35%,transparent)}
.gs-btn.icon{padding:0;width:48px;min-width:48px;border-radius:16px}
.gs-menu{position:fixed;inset:0;display:grid;place-items:center;z-index:40;background:radial-gradient(ellipse at center,rgba(0,0,0,.25),rgba(0,0,0,.6));pointer-events:auto;font-family:var(--gs-font);color:var(--gs-color);animation:gs-fade .25s ease both}
.gs-menu .gs-panel{display:flex;flex-direction:column;align-items:stretch;gap:12px;min-width:min(320px,86vw);max-width:min(440px,92vw);padding:clamp(22px,4vw,36px);text-align:center;animation:gs-rise .4s cubic-bezier(.2,.9,.3,1.25) both}
.gs-menu .gs-title{font-size:clamp(28px,6vw,46px);margin-bottom:2px}
.gs-menu .gs-sub{color:var(--gs-muted);font-size:15px;margin:-4px 0 10px;line-height:1.45}
.gs-menu .gs-btn{width:100%;justify-content:flex-start;padding-left:22px}
.gs-menu .gs-btn .gs-hint{margin-left:auto;opacity:.6;font-size:.8em;text-transform:none;letter-spacing:0}
.gs-foot{color:var(--gs-muted);font-size:12px;letter-spacing:.08em;margin-top:6px}
.gs-chip{display:inline-flex;align-items:center;gap:8px;padding:6px 14px 6px 8px;border-radius:999px;background:var(--gs-panel);border:${t.border};box-shadow:0 4px 14px rgba(0,0,0,.2);${blur}font-family:var(--gs-display);font-weight:${t.weight};font-size:clamp(15px,2.4vw,20px);color:var(--gs-color);text-shadow:${t.textShadow};font-variant-numeric:tabular-nums}
.gs-chip .gs-icon{width:1.35em;height:1.35em;padding:4px;border-radius:999px;background:var(--gs-accent);color:var(--gs-on-accent)}
.gs-chip.bump{animation:gs-bump .28s ease-out}
.gs-icon{width:1.2em;height:1.2em;flex:none;display:inline-block;vertical-align:-.2em}
.gs-float{position:fixed;left:0;top:0;z-index:20;pointer-events:none;white-space:nowrap;font-family:var(--gs-display);font-weight:900;letter-spacing:.02em;will-change:transform,opacity;-webkit-text-stroke:3px rgba(0,0,0,.55);paint-order:stroke fill;text-shadow:0 3px 10px rgba(0,0,0,.35)}
@keyframes gs-rise{from{opacity:0;transform:translateY(18px) scale(.96)}to{opacity:1;transform:none}}
@keyframes gs-fade{from{opacity:0}to{opacity:1}}
@keyframes gs-pulse{0%,100%{transform:scale(1)}50%{transform:scale(1.05)}}
@keyframes gs-bump{0%{transform:scale(1)}40%{transform:scale(1.18)}100%{transform:scale(1)}}
@media (prefers-reduced-motion:reduce){.gs-flow-panel,.gs-menu,.gs-menu .gs-panel,.gs-flow-hint,.gs-chip.bump{animation:none!important}}`;
}

function iconSvg(name: IconName, extra = ""): string {
  const d = ICONS[name];
  const filled = d.startsWith("f:");
  const path = filled ? d.slice(2) : d;
  const paint = filled ? `fill="currentColor"` : `fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"`;
  return `<svg class="gs-icon${extra ? ` ${extra}` : ""}" viewBox="0 0 24 24" aria-hidden="true" ${paint}><path d="${path}"/></svg>`;
}

const el = (tag: string, cls: string, html = "") => {
  const e = document.createElement(tag);
  e.className = cls;
  if (html) e.innerHTML = html;
  return e;
};

export type MenuItem = { label: string; icon?: IconName; hint?: string; ghost?: boolean; onSelect: () => void };

export const ui = {
  /**
   * Applies a theme (name, overrides, or both) and returns ready-made themes for
   * Hud and GameFlow. Call once at start (again to switch).
   */
  theme(name: keyof typeof UI_THEMES | Partial<UiTheme> = "glass", overrides: Partial<UiTheme> = {}) {
    const base = typeof name === "string" ? UI_THEMES[name] : { ...UI_THEMES.glass, ...name };
    active = { ...base, ...overrides };
    styleEl ??= document.head.appendChild(document.createElement("style"));
    styleEl.textContent = css(active);
    return {
      theme: active,
      hud: { font: active.font, color: active.color, accent: active.accent, panel: "transparent", shadow: active.textShadow },
      flow: { font: active.font, color: active.color, accent: active.accent, panel: "transparent" },
    };
  },
  /** SVG markup for an icon (inherits colour and font size). */
  icon: (name: IconName) => iconSvg(name),
  /** A pressable button element (not attached). */
  button(label: string, onClick: () => void, options: { icon?: IconName; ghost?: boolean; hint?: string } = {}) {
    const b = el("button", `gs-btn${options.ghost ? " ghost" : ""}${label ? "" : " icon"}`) as HTMLButtonElement;
    b.innerHTML = `${options.icon ? iconSvg(options.icon) : ""}${label ? `<span>${label}</span>` : ""}${options.hint ? `<span class="gs-hint">${options.hint}</span>` : ""}`;
    if (!label && options.icon) b.setAttribute("aria-label", options.icon);
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      onClick();
    });
    return b;
  },
  /** A themed panel; position it with css, e.g. ui.panel("<b>Wave 3</b>", "position:fixed;top:16px;left:50%;translate:-50% 0"). */
  panel(html: string, style = "") {
    if (!styleEl) ui.theme();
    const p = el("div", "gs-panel gs-ui", html);
    p.style.cssText = `padding:14px 20px;${style}`;
    document.body.appendChild(p);
    return p;
  },
  /** Full-screen menu with keyboard (arrows/WASD + Enter), mouse and touch. close() removes it. */
  menu(options: { title: string; subtitle?: string; items: MenuItem[]; footer?: string; onClose?: () => void }) {
    if (!styleEl) ui.theme();
    const root = el("div", "gs-menu gs-ui");
    const panel = el("div", "gs-panel");
    panel.append(el("div", "gs-title", options.title));
    if (options.subtitle) panel.append(el("div", "gs-sub", options.subtitle));
    const buttons = options.items.map((item, i) => {
      const b = ui.button(item.label, () => select(i), { icon: item.icon, ghost: item.ghost, hint: item.hint });
      b.addEventListener("pointerenter", () => focus(i));
      panel.append(b);
      return b;
    });
    if (options.footer) panel.append(el("div", "gs-foot", options.footer));
    root.append(panel);
    document.body.appendChild(root);
    let index = 0;
    const focus = (i: number) => {
      index = (i + buttons.length) % buttons.length;
      buttons.forEach((b, j) => b.classList.toggle("is-focused", j === index));
    };
    const select = (i: number) => {
      close();
      options.items[i]?.onSelect();
    };
    const onKey = (e: KeyboardEvent) => {
      if (["ArrowDown", "KeyS"].includes(e.code)) focus(index + 1);
      else if (["ArrowUp", "KeyW"].includes(e.code)) focus(index - 1);
      else if (["Enter", "Space", "NumpadEnter"].includes(e.code)) select(index);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    const close = () => {
      window.removeEventListener("keydown", onKey, true);
      root.remove();
      options.onClose?.();
    };
    focus(0);
    return { root, close, focus };
  },
  /** Icon + number pill for the HUD; set() bumps it. Placed top-left/right in a column, or pass a parent. */
  chip(iconName: IconName, initial: number | string = 0, options: { corner?: "left" | "right"; parent?: HTMLElement; id?: string } = {}) {
    if (!styleEl) ui.theme();
    const c = el("div", "gs-chip gs-ui", `${iconSvg(iconName)}<span></span>`);
    const value = c.querySelector("span")!;
    let parent = options.parent;
    if (!parent) {
      const id = `gs-corner-${options.corner ?? "left"}`;
      parent = document.getElementById(id) ?? undefined;
      if (!parent) {
        parent = el("div", "gs-ui");
        parent.id = id;
        const side = options.corner === "right" ? "right:max(16px,env(safe-area-inset-right))" : "left:max(16px,env(safe-area-inset-left))";
        parent.style.cssText = `position:fixed;top:max(16px,env(safe-area-inset-top));${side};display:flex;flex-direction:column;gap:8px;align-items:${options.corner === "right" ? "flex-end" : "flex-start"};z-index:11;pointer-events:none`;
        document.body.appendChild(parent);
      }
    }
    parent.appendChild(c);
    const set = (v: number | string) => {
      if (value.textContent !== String(v) && value.textContent !== "") {
        c.classList.remove("bump");
        void c.offsetWidth;
        c.classList.add("bump");
      }
      value.textContent = String(v);
    };
    set(initial);
    return { el: c, set };
  },
};

type Float = { el: HTMLDivElement; pos: Vector3; t: number; life: number; rise: number; drift: number; scale: number; shake: number; half: number };

/**
 * Screen-space numbers and words that pop out of the world (damage, +score,
 * combo, "PERFECT!"). Pooled DOM, follows the world point, fades out.
 * Call update(dt) every frame.
 */
export class FloatingText {
  private readonly items: Float[] = [];
  private readonly pool: HTMLDivElement[] = [];
  private readonly v = new Vector3();

  constructor(
    private readonly camera: Camera,
    private readonly options: { color?: string; size?: number; max?: number } = {},
  ) {
    if (!styleEl) ui.theme();
  }

  pop(text: string, at: { x: number; y: number; z: number }, o: { color?: string; size?: number; crit?: boolean; seconds?: number; rise?: number } = {}) {
    if (this.items.length >= (this.options.max ?? 40)) this.recycle(this.items.shift()!);
    const node = this.pool.pop() ?? (el("div", "gs-float") as HTMLDivElement);
    node.textContent = text;
    const size = (o.size ?? this.options.size ?? 26) * (o.crit ? 1.5 : 1);
    node.style.fontSize = `${size}px`;
    node.style.color = o.color ?? (o.crit ? active.accent : (this.options.color ?? "#ffffff"));
    node.style.opacity = "0";
    document.body.appendChild(node);
    const scale = o.crit ? 1.35 : 1;
    // Half the popped width, so text near the screen edge stays readable.
    const half = (node.offsetWidth * scale * 1.2) / 2;
    this.items.push({ el: node, pos: new Vector3(at.x, at.y, at.z), t: 0, life: o.seconds ?? (o.crit ? 1.1 : 0.85), rise: o.rise ?? 70, drift: (Math.random() - 0.5) * 40, scale, shake: o.crit ? 6 : 0, half });
  }

  private recycle(f: Float) {
    f.el.remove();
    this.pool.push(f.el);
  }

  update(dt: number) {
    const w = window.innerWidth;
    const h = window.innerHeight;
    for (let i = this.items.length - 1; i >= 0; i--) {
      const f = this.items[i]!;
      f.t += dt;
      const k = f.t / f.life;
      if (k >= 1) {
        this.items.splice(i, 1);
        this.recycle(f);
        continue;
      }
      this.v.copy(f.pos).project(this.camera);
      if (this.v.z > 1) {
        f.el.style.opacity = "0";
        continue;
      }
      const pop = k < 0.15 ? 0.5 + (k / 0.15) * 0.7 : k < 0.3 ? 1.2 - ((k - 0.15) / 0.15) * 0.2 : 1;
      const ease = 1 - (1 - k) ** 3;
      const shake = f.shake * (1 - k) * Math.sin(f.t * 60);
      const x = Math.min(w - f.half - 6, Math.max(f.half + 6, (this.v.x * 0.5 + 0.5) * w + f.drift * ease + shake));
      const y = (-this.v.y * 0.5 + 0.5) * h - f.rise * ease;
      f.el.style.transform = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0) translate(-50%,-50%) scale(${(pop * f.scale).toFixed(3)})`;
      f.el.style.opacity = String(k > 0.65 ? 1 - (k - 0.65) / 0.35 : 1);
    }
  }

  clear() {
    for (const f of this.items) this.recycle(f);
    this.items.length = 0;
  }
}
