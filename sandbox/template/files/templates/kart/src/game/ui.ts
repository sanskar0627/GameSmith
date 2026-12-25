import { assetUrl, isTouchDevice, ui, type IconName } from "../kit";
import { CONFIG } from "./config";
import { formatTime, ordinal } from "./layout";
import type { Save } from "./save";
import { THEME, type Racer } from "./theme";

export type ResultRow = { name: string; color: string; time: number | null; player: boolean };

export type UiHandlers = {
  start(): void;
  pause(): void;
  resume(): void;
  restart(): void;
  home(): void;
  nextRacer(dir: number): void;
  toggleMute(): boolean;
  muted(): boolean;
  click(): void;
};

export type TouchState = { left: boolean; right: boolean; drift: boolean; brake: boolean };

const T = THEME.ui;
const CSS = `
#kt{position:fixed;inset:0;pointer-events:none;z-index:10;font-family:var(--gs-font);color:var(--gs-color);user-select:none;-webkit-user-select:none;-webkit-tap-highlight-color:transparent}
#kt *{box-sizing:border-box}
#kt .scr{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;opacity:0;visibility:hidden;transition:opacity .3s ease,visibility 0s linear .3s;padding:calc(16px + env(safe-area-inset-top)) calc(16px + env(safe-area-inset-right)) calc(20px + env(safe-area-inset-bottom)) calc(16px + env(safe-area-inset-left))}
#kt .scr.on{opacity:1;visibility:visible;transition:opacity .3s ease}
#kt .shade{background:linear-gradient(180deg,rgba(0,8,30,.55) 0%,rgba(0,0,0,0) 34%,rgba(0,0,0,0) 58%,rgba(0,8,30,.65) 100%);pointer-events:auto}
#kt .dim{background:rgba(4,8,24,.55);backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px);justify-content:center;pointer-events:auto}
#kt .logo{font-family:var(--gs-display);font-weight:900;font-size:clamp(48px,12vmin,120px);line-height:.92;text-align:center;margin-top:clamp(18px,7vh,96px);color:${T.logo[1]};-webkit-text-stroke:clamp(3px,.7vmin,6px) ${T.logoStroke};paint-order:stroke fill;text-shadow:0 .06em 0 ${T.logo[2]},0 .11em 0 ${T.logoStroke},0 .18em .25em rgba(0,0,0,.4);transform:rotate(-4deg) skewX(-6deg);letter-spacing:.01em;text-transform:uppercase}
#kt .logo span{color:${T.logo[0]}}
#kt .tag{margin-top:16px;font-weight:800;font-size:clamp(14px,2.5vmin,20px);text-align:center;max-width:30ch;text-shadow:0 2px 8px rgba(0,0,0,.6)}
#kt .grow{flex:1}
#kt .pulse{animation:gs-pulse 1.6s ease-in-out infinite}
#kt .chips{display:flex;gap:10px;flex-wrap:wrap;justify-content:center;margin-bottom:14px}
#kt .racer{display:flex;align-items:center;gap:10px;margin-bottom:14px;pointer-events:auto}
#kt .racer .card{display:flex;align-items:center;gap:12px;padding:8px 18px 8px 8px;border-radius:999px;background:var(--gs-panel);border:2px solid rgba(255,255,255,.16);font-family:var(--gs-display);font-weight:900;font-size:clamp(15px,2.4vmin,20px);min-width:200px}
#kt .racer img{width:52px;height:52px;border-radius:50%;background:rgba(255,255,255,.12);object-fit:contain}
#kt .racer i{display:block;width:12px;height:12px;border-radius:50%;margin-left:auto}
#kt .row{display:flex;gap:12px;flex-wrap:wrap;justify-content:center;margin-top:12px;pointer-events:auto}
#kt .hint{margin-top:14px;font-size:clamp(12px,1.8vmin,15px);font-weight:700;opacity:.9;text-align:center;text-shadow:0 1px 6px rgba(0,0,0,.7);max-width:46ch}
#kt .big{font-family:var(--gs-display);font-size:clamp(28px,6vmin,48px);font-weight:900}
#kt .panel{width:min(460px,100%);max-height:100%;overflow:auto;padding:clamp(18px,3.4vmin,30px);text-align:center}
#kt .panel h2{margin:0 0 6px;font-family:var(--gs-display);font-weight:900;font-size:clamp(28px,6vmin,46px);text-transform:uppercase;letter-spacing:.02em}
#kt table{width:100%;border-collapse:separate;border-spacing:0 6px;margin:10px 0 4px;font-weight:800}
#kt td{padding:9px 10px;background:rgba(255,255,255,.07)}
#kt td:first-child{border-radius:12px 0 0 12px;width:46px;font-family:var(--gs-display);font-size:18px}
#kt td:last-child{border-radius:0 12px 12px 0;text-align:right;font-variant-numeric:tabular-nums}
#kt tr.me td{background:color-mix(in srgb,var(--gs-accent) 30%,transparent)}
#kt td .dot{display:inline-block;width:11px;height:11px;border-radius:50%;margin-right:8px;vertical-align:0}
#kt .ribbon{display:inline-block;padding:5px 14px;border-radius:10px;background:${T.good};color:#062b16;font-weight:900;font-size:14px;letter-spacing:.06em;text-transform:uppercase}
#kt .hud{position:absolute;inset:0;display:none}
#kt .hud.on{display:block}
#kt .pos{position:absolute;left:calc(14px + env(safe-area-inset-left));top:calc(70px + env(safe-area-inset-top));font-family:var(--gs-display);font-weight:900;line-height:.9;-webkit-text-stroke:4px rgba(0,0,0,.55);paint-order:stroke fill;text-shadow:0 4px 0 rgba(0,0,0,.35)}
#kt .pos b{font-size:clamp(54px,12vmin,96px)}
#kt .pos small{font-size:clamp(20px,4vmin,32px);opacity:.9;margin-left:4px}
#kt .pos.bump{animation:kt-bump .35s ease-out}
#kt .tr{position:absolute;right:calc(14px + env(safe-area-inset-right));top:calc(14px + env(safe-area-inset-top));display:flex;flex-direction:column;align-items:flex-end;gap:8px}
#kt .pause{position:absolute;left:calc(14px + env(safe-area-inset-left));top:calc(14px + env(safe-area-inset-top));pointer-events:auto}
#kt .speed{position:absolute;right:calc(18px + env(safe-area-inset-right));bottom:calc(18px + env(safe-area-inset-bottom));text-align:right;font-family:var(--gs-display);font-weight:900;text-shadow:0 3px 0 rgba(0,0,0,.35)}
#kt .speed b{font-size:clamp(34px,7vmin,60px);font-variant-numeric:tabular-nums;line-height:1}
#kt .speed small{display:block;font-size:13px;opacity:.75;letter-spacing:.14em}
#kt .meter{width:clamp(120px,24vmin,200px);height:12px;border-radius:999px;background:rgba(0,0,0,.4);margin-top:8px;overflow:hidden;box-shadow:0 0 0 2px rgba(255,255,255,.18)}
#kt .meter i{display:block;height:100%;width:0;border-radius:999px;background:linear-gradient(90deg,${THEME.particles.drift[0]},${THEME.particles.drift[1]},${THEME.particles.drift[2]});transition:width .08s linear}
#kt .count{position:absolute;inset:0;display:grid;place-items:center;font-family:var(--gs-display);font-weight:900;font-size:clamp(90px,26vmin,240px);color:var(--gs-accent);-webkit-text-stroke:6px rgba(0,0,0,.6);paint-order:stroke fill;text-shadow:0 10px 0 rgba(0,0,0,.3)}
#kt .count span{animation:kt-pop .9s ease-out both}
#kt .banner{position:absolute;left:50%;top:calc(26% + env(safe-area-inset-top));translate:-50% 0;font-family:var(--gs-display);font-weight:900;font-size:clamp(24px,5.4vmin,44px);text-transform:uppercase;letter-spacing:.04em;padding:8px 22px;border-radius:16px;background:rgba(0,0,0,.45);white-space:nowrap;display:none}
#kt .banner.on{display:block;animation:kt-blink .6s steps(2) infinite}
#kt .toasts{position:absolute;left:0;right:0;top:calc(16% + env(safe-area-inset-top));display:flex;flex-direction:column;align-items:center;gap:8px}
#kt .toast{font-family:var(--gs-display);font-weight:900;font-size:clamp(18px,3.6vmin,30px);padding:8px 20px;border-radius:14px;background:rgba(0,0,0,.45);text-transform:uppercase;letter-spacing:.03em;color:var(--gs-accent);text-shadow:0 2px 0 rgba(0,0,0,.4);animation:kt-toast 1.7s ease forwards}
#kt .pads{position:absolute;left:0;right:0;bottom:0;height:46%;display:none;pointer-events:none}
#kt .pads.on{display:block}
#kt .pad{position:absolute;bottom:calc(18px + env(safe-area-inset-bottom));width:clamp(74px,22vmin,104px);height:clamp(74px,22vmin,104px);border-radius:28px;display:grid;place-items:center;background:rgba(0,0,0,.28);border:3px solid rgba(255,255,255,.55);color:#fff;pointer-events:auto;touch-action:none;font-family:var(--gs-display);font-weight:900;font-size:15px;letter-spacing:.06em;transition:transform .08s,background .08s}
#kt .pad .gs-icon{width:44%;height:44%}
#kt .pad.on{transform:scale(.93);background:color-mix(in srgb,var(--gs-accent) 55%,transparent)}
#kt .pad.l{left:calc(16px + env(safe-area-inset-left))}
#kt .pad.r{left:calc(30px + clamp(74px,22vmin,104px) + env(safe-area-inset-left))}
#kt .pad.d{right:calc(16px + env(safe-area-inset-right));width:clamp(96px,28vmin,132px);height:clamp(96px,28vmin,132px);border-radius:50%;bottom:calc(26px + env(safe-area-inset-bottom))}
#kt .pad.b{right:calc(28px + clamp(96px,28vmin,132px) + env(safe-area-inset-right));width:clamp(60px,16vmin,78px);height:clamp(60px,16vmin,78px);border-radius:50%}
#kt.touch .speed{bottom:calc(36px + clamp(96px,28vmin,132px) + env(safe-area-inset-bottom))}
@media (min-aspect-ratio:11/10){#kt .title{align-items:flex-start;padding-left:calc(5vw + env(safe-area-inset-left))}#kt .title .tag,#kt .title .hint{text-align:left}#kt .title .chips,#kt .title .row{justify-content:flex-start}}
#kt .scr.on .panel{animation:kt-rise .42s cubic-bezier(.2,.9,.3,1.25) both}
#kt .scr.on .panel .row>*{animation:kt-rise .38s cubic-bezier(.2,.9,.3,1.25) both}
#kt .scr.on .panel .row>*:nth-child(2){animation-delay:.06s}
#kt .scr.on .panel tr{animation:kt-rise .35s ease both}
#kt .scr.on .panel tr:nth-child(2){animation-delay:.05s}
#kt .scr.on .panel tr:nth-child(3){animation-delay:.1s}
#kt .scr.on .panel tr:nth-child(4){animation-delay:.15s}
#kt .scr.on .panel tr:nth-child(5){animation-delay:.2s}
#kt .hud.on .pos:not(.bump),#kt .hud.on .tr,#kt .hud.on .pause{animation:kt-slide .4s cubic-bezier(.2,.9,.3,1.2) both}
#kt .hud.on .speed{animation:kt-rise .4s cubic-bezier(.2,.9,.3,1.2) .1s both}
@keyframes kt-rise{from{opacity:0;transform:translateY(18px) scale(.96)}to{opacity:1;transform:none}}
@keyframes kt-slide{from{opacity:0;transform:translateY(-14px)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){#kt *{animation:none!important;transition:none!important}}
@keyframes kt-pop{0%{transform:scale(2.2);opacity:0}25%{transform:scale(.9);opacity:1}45%{transform:scale(1.05)}100%{transform:scale(1);opacity:.0}}
@keyframes kt-bump{0%{transform:scale(1)}40%{transform:scale(1.25)}100%{transform:scale(1)}}
@keyframes kt-blink{0%{opacity:1}100%{opacity:.35}}
@keyframes kt-toast{0%{opacity:0;transform:translateY(10px) scale(.9)}12%{opacity:1;transform:none}80%{opacity:1}100%{opacity:0;transform:translateY(-12px)}}
`;

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", html = ""): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html;
  return e;
};
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export class Ui {
  private root = el("div");
  private title = el("div", "scr shade title");
  private hud = el("div", "hud");
  private paused = el("div", "scr dim");
  private results = el("div", "scr dim");
  private countEl = el("div", "count");
  private posEl = el("div", "pos");
  private lapChip: { set(v: string | number): void };
  private timeChip: { set(v: string | number): void };
  private speedEl = el("b");
  private meterEl = el("i");
  private banner = el("div", "banner");
  private toasts = el("div", "toasts");
  private racerCard = el("div", "card");
  private chips = el("div", "chips");
  private padsEl = el("div", "pads");
  private cta: HTMLButtonElement;
  private lastPos = 0;
  readonly touch: TouchState = { left: false, right: false, drift: false, brake: false };
  ready = false;

  constructor(
    private save: Save,
    private h: UiHandlers,
  ) {
    ui.theme(T.theme, T.overrides);
    const style = el("style");
    style.textContent = CSS;
    document.head.appendChild(style);
    this.root.id = "kt";
    if (isTouchDevice()) this.root.classList.add("touch");
    document.body.appendChild(this.root);

    const words = THEME.title.split(" ");
    const logo = words.length > 1 ? `<span>${esc(words[0]!)}</span><br>${esc(words.slice(1).join(" "))}` : esc(THEME.title);
    this.cta = ui.button("Loading", () => this.ready && h.start(), { icon: "flag" });
    const racerRow = el("div", "racer");
    racerRow.append(ui.button("", () => h.nextRacer(-1), { icon: "left", ghost: true }), this.racerCard, ui.button("", () => h.nextRacer(1), { icon: "right", ghost: true }));
    const actions = el("div", "row");
    actions.append(this.cta);
    this.title.append(
      el("div", "logo", logo),
      el("div", "tag", esc(THEME.tagline)),
      el("div", "grow"),
      this.chips,
      racerRow,
      actions,
      el("div", "hint", isTouchDevice() ? "Hold the arrows to steer. Hold DRIFT in a corner, let go for a boost." : "Arrows or WASD to drive. Hold Space or Shift in a corner to drift, let go for a boost. P to pause."),
    );
    this.title.addEventListener("click", (e) => {
      if ((e.target as HTMLElement).closest("button") || !this.ready) return;
      h.start();
    });

    const pause = ui.button("", () => h.pause(), { icon: "pause" });
    pause.classList.add("pause");
    const tr = el("div", "tr");
    this.lapChip = ui.chip("flag", "", { parent: tr });
    this.timeChip = ui.chip("timer", "0:00.00", { parent: tr });
    const speed = el("div", "speed");
    const meter = el("div", "meter");
    meter.append(this.meterEl);
    speed.append(this.speedEl, el("small", "", "KM/H"), meter);
    this.hud.append(pause, this.posEl, tr, speed, this.banner, this.toasts, this.padsEl);
    this.buildPads();
    this.root.append(this.title, this.hud, this.countEl, this.paused, this.results);
    this.refreshTitle();
  }

  private buildPads() {
    const make = (cls: string, icon: IconName | null, label: string, key: keyof TouchState) => {
      const p = el("div", `pad ${cls}`, icon ? ui.icon(icon) : label);
      const set = (on: boolean) => {
        this.touch[key] = on;
        p.classList.toggle("on", on);
      };
      p.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        p.setPointerCapture?.(e.pointerId);
        set(true);
      });
      for (const ev of ["pointerup", "pointercancel", "lostpointercapture"]) p.addEventListener(ev, () => set(false));
      this.padsEl.append(p);
    };
    make("l", "left", "", "left");
    make("r", "right", "", "right");
    make("d", null, THEME.words.drift.toUpperCase(), "drift");
    make("b", null, "BRAKE", "brake");
  }

  setRacer(racer: Racer) {
    this.racerCard.innerHTML = `<img alt="" src="${assetUrl(racer.model, "thumb")}"><span>${esc(racer.name)}</span><i style="background:${racer.color}"></i>`;
  }

  refreshTitle() {
    const s = this.save;
    const chip = (icon: IconName, text: string) => `<div class="gs-chip">${ui.icon(icon)}<span>${text}</span></div>`;
    this.chips.innerHTML = chip("trophy", `${s.wins} wins`) + chip("timer", s.bestRace ? formatTime(s.bestRace) : "--:--") + chip("bolt", s.bestLap ? `Lap ${formatTime(s.bestLap)}` : "No lap yet");
  }

  setReady() {
    this.ready = true;
    const label = this.cta.querySelector("span");
    if (label) label.textContent = isTouchDevice() ? `Tap to ${THEME.words.race}` : `Space to ${THEME.words.race}`;
    this.cta.classList.add("pulse");
  }

  private show(screen: HTMLElement | null) {
    for (const s of [this.title, this.paused, this.results]) s.classList.toggle("on", s === screen);
  }

  showTitle() {
    this.refreshTitle();
    this.hud.classList.remove("on");
    this.padsEl.classList.remove("on");
    this.countEl.innerHTML = "";
    this.show(this.title);
  }

  showHud() {
    this.hud.classList.add("on");
    this.padsEl.classList.toggle("on", isTouchDevice());
    this.show(null);
  }

  countdown(value: number | string) {
    this.countEl.innerHTML = `<span>${esc(String(value))}</span>`;
  }

  clearCountdown() {
    this.countEl.innerHTML = "";
  }

  showPause() {
    this.paused.innerHTML = "";
    const panel = el("div", "panel gs-panel", "<h2>Paused</h2>");
    const row = el("div", "row");
    row.append(ui.button("Resume", () => this.h.resume(), { icon: "play" }), ui.button("Restart", () => this.h.restart(), { icon: "restart", ghost: true }));
    const row2 = el("div", "row");
    const mute = ui.button(this.h.muted() ? "Sound off" : "Sound on", () => {
      const span = mute.querySelector("span");
      if (span) span.textContent = this.h.toggleMute() ? "Sound off" : "Sound on";
    }, { icon: "sound", ghost: true });
    row2.append(mute, ui.button("Quit", () => this.h.home(), { icon: "home", ghost: true }));
    panel.append(row, row2);
    this.paused.append(panel);
    this.show(this.paused);
  }

  showResults(place: number, rows: ResultRow[], bestLap: number | null, newRecord: boolean) {
    this.hud.classList.remove("on");
    this.padsEl.classList.remove("on");
    this.results.innerHTML = "";
    const headline = place === 1 ? "You win!" : place <= 3 ? `${ordinal(place)} place!` : `${ordinal(place)} place`;
    const panel = el("div", "panel gs-panel", `<h2>${esc(headline)}</h2>${newRecord ? '<span class="ribbon">New record!</span>' : ""}`);
    const table = el("table");
    rows.forEach((r, i) => {
      const tr = el("tr", r.player ? "me" : "", `<td>${i + 1}</td><td style="text-align:left"><span class="dot" style="background:${r.color}"></span>${esc(r.name)}</td><td>${r.time === null ? "DNF" : formatTime(r.time)}</td>`);
      table.append(tr);
    });
    panel.append(table);
    if (bestLap) panel.append(el("div", "hint", `Best lap ${formatTime(bestLap)}`));
    const row = el("div", "row");
    row.append(ui.button("Race again", () => this.h.restart(), { icon: "restart" }), ui.button("Menu", () => this.h.home(), { icon: "home", ghost: true }));
    panel.append(row);
    this.results.append(panel);
    this.show(this.results);
  }

  updateHud(position: number, total: number, lap: number, time: number, kmh: number, drift: number) {
    if (position !== this.lastPos) {
      this.posEl.innerHTML = `<b style="color:${T.position[Math.min(position, 4) - 1]}">${position}</b><small>${ordinal(position).slice(-2)} / ${total}</small>`;
      if (this.lastPos) {
        this.posEl.classList.remove("bump");
        void this.posEl.offsetWidth;
        this.posEl.classList.add("bump");
      }
      this.lastPos = position;
    }
    this.lapChip.set(`${THEME.words.lap} ${Math.max(1, Math.min(CONFIG.laps, lap))}/${CONFIG.laps}`);
    this.timeChip.set(formatTime(time));
    const s = String(Math.round(kmh));
    if (this.speedEl.textContent !== s) this.speedEl.textContent = s;
    this.meterEl.style.width = `${Math.round(Math.min(1, drift) * 100)}%`;
  }

  resetHud() {
    this.lastPos = 0;
  }

  wrongWay(on: boolean) {
    if (on) this.banner.textContent = "Wrong way!";
    this.banner.classList.toggle("on", on);
  }

  toast(text: string) {
    const t = el("div", "toast", esc(text));
    this.toasts.append(t);
    setTimeout(() => t.remove(), 1750);
  }
}
