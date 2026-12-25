import { assetUrl, isTouchDevice, ui } from "../kit";
import { LEVELS } from "./levels";
import { totalStars, unlocked, type Save } from "./save";
import { THEME } from "./theme";

export type UiHandlers = {
  play(index: number): void;
  pause(): void;
  resume(): void;
  retry(): void;
  next(): void;
  levels(): void;
  home(): void;
  skin(dir: number): void;
  toggleMute(): boolean;
  muted(): boolean;
};

export type LevelResult = { stars: boolean[]; coins: number; totalCoins: number; time: number; score: number; record: boolean; last: boolean };

const T = THEME.ui;
const CSS = `
#pf{position:fixed;inset:0;pointer-events:none;z-index:10;font-family:var(--gs-font);user-select:none;-webkit-user-select:none;-webkit-tap-highlight-color:transparent}
#pf *{box-sizing:border-box}
#pf .scr{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;opacity:0;visibility:hidden;transition:opacity .3s ease,visibility 0s linear .3s;padding:calc(16px + env(safe-area-inset-top)) calc(16px + env(safe-area-inset-right)) calc(20px + env(safe-area-inset-bottom)) calc(16px + env(safe-area-inset-left))}
#pf .scr.on{opacity:1;visibility:visible;transition:opacity .3s ease}
#pf .shade{background:linear-gradient(180deg,rgba(40,20,0,.25) 0%,rgba(0,0,0,0) 35%,rgba(0,0,0,0) 60%,rgba(40,20,0,.45) 100%);pointer-events:auto}
#pf .dim{background:rgba(40,20,10,.35);backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px);justify-content:center;pointer-events:auto}
#pf .logo{font-family:var(--gs-display);font-weight:900;font-size:clamp(50px,12.5vmin,124px);line-height:.92;text-align:center;margin-top:clamp(18px,7vh,96px);color:${T.logo[1]};-webkit-text-stroke:clamp(3px,.75vmin,7px) ${T.logoStroke};paint-order:stroke fill;text-shadow:0 .06em 0 ${T.logo[2]},0 .11em 0 ${T.logoStroke},0 .2em .3em rgba(0,0,0,.35);transform:rotate(-3deg)}
#pf .logo span{color:${T.logo[0]}}
#pf .tag{margin-top:16px;color:#fff;font-weight:800;font-size:clamp(14px,2.6vmin,21px);text-align:center;max-width:30ch;text-shadow:0 2px 0 rgba(60,30,10,.5),0 2px 10px rgba(0,0,0,.35)}
#pf .grow{flex:1}
#pf .pulse{animation:gs-pulse 1.6s ease-in-out infinite}
#pf .gs-btn.alt{background:#fff;color:var(--gs-color)}
#pf .row{display:flex;gap:12px;flex-wrap:wrap;justify-content:center;margin-top:12px;pointer-events:auto}
#pf .skin{display:flex;align-items:center;gap:10px;margin-bottom:12px;pointer-events:auto}
#pf .skin .card{display:flex;align-items:center;gap:12px;padding:6px 18px 6px 6px;border-radius:999px;background:var(--gs-panel);border:3px solid #fff;color:var(--gs-color);font-family:var(--gs-display);font-weight:900;font-size:clamp(15px,2.4vmin,20px);min-width:190px;box-shadow:0 6px 0 rgba(120,60,20,.25)}
#pf .skin img{width:52px;height:52px;border-radius:50%;background:rgba(255,160,80,.18);object-fit:contain}
#pf .skin small{margin-left:auto;font-size:13px;opacity:.75;display:flex;align-items:center;gap:4px}
#pf .hint{margin-top:14px;color:#fff;font-size:clamp(12px,1.8vmin,15px);font-weight:700;text-align:center;text-shadow:0 1px 0 rgba(60,30,10,.5),0 1px 8px rgba(0,0,0,.4);max-width:46ch}
#pf .panel{width:min(520px,100%);max-height:100%;overflow:auto;padding:clamp(18px,3.4vmin,30px);text-align:center;color:var(--gs-color)}
#pf .panel h2{margin:0 0 6px;font-family:var(--gs-display);font-weight:900;font-size:clamp(28px,6vmin,46px)}
#pf .panel p{margin:4px 0;color:var(--gs-muted);font-weight:700}
#pf .levels{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:12px;margin:14px 0 4px}
#pf .lv{all:unset;cursor:pointer;display:flex;flex-direction:column;gap:6px;align-items:center;padding:14px 10px;border-radius:20px;background:#fff;box-shadow:0 6px 0 rgba(200,120,60,.35);font-family:var(--gs-display);font-weight:900;color:var(--gs-color);pointer-events:auto;transition:transform .1s}
#pf .lv:active{transform:translateY(3px)}
#pf .lv b{font-size:34px;line-height:1;color:var(--gs-accent)}
#pf .lv span{font-size:15px}
#pf .lv small{font-size:12px;color:var(--gs-muted)}
#pf .lv.locked{opacity:.5;cursor:default}
#pf .stars{display:flex;gap:4px;justify-content:center}
#pf .stars .gs-icon{width:22px;height:22px;color:rgba(120,80,40,.25)}
#pf .stars .on .gs-icon,#pf .stars .gs-icon.on{color:${T.star};filter:drop-shadow(0 2px 0 rgba(150,90,0,.5))}
#pf .big .gs-icon{width:56px;height:56px}
#pf .big .gs-icon.on{animation:pf-star .5s cubic-bezier(.2,.9,.3,1.5) both}
#pf .stat{display:flex;justify-content:center;gap:18px;margin:12px 0 4px;font-weight:900;font-size:18px}
#pf .hud{position:absolute;inset:0;display:none;color:${T.hud}}
#pf .hud.on{display:block}
#pf .tl{position:absolute;left:calc(14px + env(safe-area-inset-left));top:calc(14px + env(safe-area-inset-top));display:flex;gap:10px;align-items:center;pointer-events:auto}
#pf .hearts{display:flex;gap:2px}
#pf .hearts .gs-icon{width:30px;height:30px;color:${T.heart};filter:drop-shadow(${T.hudShadow})}
#pf .hearts .gs-icon.off{color:rgba(255,255,255,.35)}
#pf .tr{position:absolute;right:calc(14px + env(safe-area-inset-right));top:calc(14px + env(safe-area-inset-top));display:flex;flex-direction:column;align-items:flex-end;gap:8px}
#pf .hudstars .gs-icon{width:28px;height:28px;color:rgba(255,255,255,.35);filter:drop-shadow(${T.hudShadow})}
#pf .hudstars .gs-icon.on{color:${T.star}}
#pf .banner{position:absolute;left:50%;top:calc(18% + env(safe-area-inset-top));translate:-50% 0;text-align:center;opacity:0;transition:opacity .4s}
#pf .banner.on{opacity:1}
#pf .banner small{display:block;font-weight:900;letter-spacing:.14em;text-transform:uppercase;font-size:14px;text-shadow:${T.hudShadow}}
#pf .banner b{display:block;font-family:var(--gs-display);font-weight:900;font-size:clamp(32px,7vmin,60px);color:${T.logo[1]};-webkit-text-stroke:4px ${T.logoStroke};paint-order:stroke fill;text-shadow:0 5px 0 ${T.logoStroke}}
#pf .toasts{position:absolute;left:0;right:0;top:calc(30% + env(safe-area-inset-top));display:flex;flex-direction:column;align-items:center;gap:8px}
#pf .toast{font-family:var(--gs-display);font-weight:900;font-size:clamp(20px,4vmin,32px);color:${T.logo[1]};-webkit-text-stroke:3px ${T.logoStroke};paint-order:stroke fill;animation:pf-toast 1.6s ease forwards}
@media (min-aspect-ratio:11/10){#pf .title{align-items:flex-start;padding-left:calc(6vw + env(safe-area-inset-left))}#pf .title .tag,#pf .title .hint{text-align:left}#pf .title .row{justify-content:flex-start}}
#pf .scr.on .panel{animation:pf-rise .42s cubic-bezier(.2,.9,.3,1.25) both}
#pf .scr.on .panel .row>*{animation:pf-rise .38s cubic-bezier(.2,.9,.3,1.25) both}
#pf .scr.on .panel .row>*:nth-child(2){animation-delay:.06s}
#pf .scr.on .panel .row>*:nth-child(3){animation-delay:.12s}
#pf .scr.on .lv{animation:pf-rise .35s ease both}
#pf .scr.on .lv:nth-child(2){animation-delay:.05s}
#pf .scr.on .lv:nth-child(3){animation-delay:.1s}
#pf .hud.on .tl,#pf .hud.on .tr{animation:pf-slide .4s cubic-bezier(.2,.9,.3,1.2) both}
#pf .banner.on b{animation:pf-pop .5s cubic-bezier(.2,.9,.3,1.4) both}
@keyframes pf-rise{from{opacity:0;transform:translateY(18px) scale(.96)}to{opacity:1;transform:none}}
@keyframes pf-slide{from{opacity:0;transform:translateY(-14px)}to{opacity:1;transform:none}}
@keyframes pf-pop{0%{opacity:0;transform:scale(.5)}100%{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){#pf *{animation:none!important;transition:none!important}}
@keyframes pf-star{0%{transform:scale(0) rotate(-40deg)}100%{transform:none}}
@keyframes pf-toast{0%{opacity:0;transform:translateY(10px) scale(.8)}12%{opacity:1;transform:none}80%{opacity:1}100%{opacity:0;transform:translateY(-14px)}}
`;

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", html = ""): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html;
  return e;
};
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const clock = (t: number) => `${Math.floor(t / 60)}:${Math.floor(t % 60).toString().padStart(2, "0")}`;
const starRow = (stars: boolean[], cls = "stars") => `<div class="${cls}">${stars.map((s) => `<span class="${s ? "on" : ""}">${ui.icon("star")}</span>`).join("")}</div>`;

export class Ui {
  private root = el("div");
  private title = el("div", "scr shade title");
  private hud = el("div", "hud");
  private modal = el("div", "scr dim");
  private skinCard = el("div", "card");
  private hearts = el("div", "hearts");
  private hudStars = el("div", "hudstars");
  private banner = el("div", "banner");
  private toasts = el("div", "toasts");
  private coinChip: { set(v: string | number): void };
  private timeChip: { set(v: string | number): void };
  private cta: HTMLButtonElement;
  private lastHearts = -1;
  private lastStars = "";
  ready = false;

  constructor(
    private save: Save,
    private h: UiHandlers,
  ) {
    ui.theme(T.theme, T.overrides);
    const style = el("style");
    style.textContent = CSS;
    document.head.appendChild(style);
    this.root.id = "pf";
    document.body.appendChild(this.root);

    const words = THEME.title.split(" ");
    const logo = words.length > 1 ? `<span>${esc(words[0]!)}</span><br>${esc(words.slice(1).join(" "))}` : esc(THEME.title);
    this.cta = ui.button("Loading", () => this.ready && h.play(this.firstOpen()), { icon: "play" });
    const skinRow = el("div", "skin");
    skinRow.append(ui.button("", () => h.skin(-1), { icon: "left", ghost: true }), this.skinCard, ui.button("", () => h.skin(1), { icon: "right", ghost: true }));
    const row = el("div", "row");
    const levels = ui.button("Levels", () => this.showLevels(), { icon: "flag" });
    levels.classList.add("alt");
    row.append(this.cta, levels);
    this.title.append(
      el("div", "logo", logo),
      el("div", "tag", esc(THEME.tagline)),
      el("div", "grow"),
      skinRow,
      row,
      el("div", "hint", isTouchDevice() ? "Drag the left stick to run, tap JUMP to jump. Land on enemies to stomp them." : "WASD or arrows to run, Space to jump (hold for higher). Land on enemies to stomp them. P to pause."),
    );
    this.title.addEventListener("click", (e) => {
      if ((e.target as HTMLElement).closest("button") || !this.ready) return;
      h.play(this.firstOpen());
    });

    const tl = el("div", "tl");
    const pause = ui.button("", () => h.pause(), { icon: "pause" });
    tl.append(pause, this.hearts);
    const tr = el("div", "tr");
    this.coinChip = ui.chip("coin", "0", { parent: tr });
    this.timeChip = ui.chip("timer", "0:00", { parent: tr });
    tr.append(this.hudStars);
    this.hud.append(tl, tr, this.banner, this.toasts);
    this.root.append(this.title, this.hud, this.modal);
  }

  private firstOpen() {
    const i = LEVELS.findIndex((l, k) => unlocked(this.save, k) && !this.save.levels[l.id]?.done);
    return i < 0 ? 0 : i;
  }

  setSkin(name: string, model: string, need: number, owned: boolean) {
    this.skinCard.innerHTML = `<img alt="" src="${assetUrl(model, "thumb")}"><span>${esc(name)}</span><small>${owned ? "" : `${ui.icon("lock")} ${need} ${ui.icon("star")}`}</small>`;
  }

  setReady() {
    this.ready = true;
    const label = this.cta.querySelector("span");
    if (label) label.textContent = isTouchDevice() ? "Tap to play" : "Space to play";
    this.cta.classList.add("pulse");
  }

  private show(screen: HTMLElement | null) {
    for (const s of [this.title, this.modal]) s.classList.toggle("on", s === screen);
  }

  showTitle() {
    this.hud.classList.remove("on");
    this.show(this.title);
  }

  showLevels() {
    this.modal.innerHTML = "";
    const panel = el("div", "panel gs-panel", `<h2>Pick a ${esc(THEME.words.level.toLowerCase())}</h2><p>${totalStars(this.save)} of ${LEVELS.length * 3} stars found</p>`);
    const grid = el("div", "levels");
    LEVELS.forEach((level, i) => {
      const rec = this.save.levels[level.id];
      const open = unlocked(this.save, i);
      const card = el("button", `lv${open ? "" : " locked"}`, `<b>${i + 1}</b><span>${esc(level.name)}</span>${starRow(rec?.stars ?? [false, false, false])}<small>${open ? (rec?.bestTime ? `Best ${clock(rec.bestTime)}` : "Not cleared") : `${ui.icon("lock")} Clear ${i}`}</small>`);
      card.addEventListener("click", (e) => {
        e.stopPropagation();
        if (open) this.h.play(i);
      });
      grid.append(card);
    });
    const row = el("div", "row");
    row.append(ui.button("Back", () => this.h.home(), { icon: "left", ghost: true }));
    panel.append(grid, row);
    this.modal.append(panel);
    this.hud.classList.remove("on");
    this.show(this.modal);
  }

  showHud() {
    this.hud.classList.add("on");
    this.show(null);
  }

  intro(index: number, name: string) {
    this.banner.innerHTML = `<small>${esc(THEME.words.level)} ${index + 1}</small><b>${esc(name)}</b>`;
    this.banner.classList.add("on");
    setTimeout(() => this.banner.classList.remove("on"), 2600);
  }

  showPause() {
    this.modal.innerHTML = "";
    const panel = el("div", "panel gs-panel", "<h2>Paused</h2>");
    const row = el("div", "row");
    row.append(ui.button("Resume", () => this.h.resume(), { icon: "play" }), ui.button("Retry", () => this.h.retry(), { icon: "restart", ghost: true }));
    const row2 = el("div", "row");
    const mute = ui.button(this.h.muted() ? "Sound off" : "Sound on", () => {
      const span = mute.querySelector("span");
      if (span) span.textContent = this.h.toggleMute() ? "Sound off" : "Sound on";
    }, { icon: "sound", ghost: true });
    row2.append(mute, ui.button("Levels", () => this.h.levels(), { icon: "flag", ghost: true }));
    panel.append(row, row2);
    this.modal.append(panel);
    this.show(this.modal);
  }

  showComplete(r: LevelResult) {
    this.hud.classList.remove("on");
    this.modal.innerHTML = "";
    const panel = el(
      "div",
      "panel gs-panel",
      `<h2>${r.last ? "Summit reached!" : "Level clear!"}</h2><div class="stars big"></div><div class="stat"><span>${ui.icon("coin")} ${r.coins}/${r.totalCoins}</span><span>${ui.icon("timer")} ${clock(r.time)}</span></div><p>Score ${r.score.toLocaleString()}${r.record ? " · New best!" : ""}</p>`,
    );
    const big = panel.querySelector(".big");
    if (big) big.innerHTML = r.stars.map((s, i) => `<span>${ui.icon("star").replace('class="gs-icon"', `class="gs-icon${s ? " on" : ""}" style="animation-delay:${0.25 + i * 0.22}s"`)}</span>`).join("");
    const row = el("div", "row");
    if (!r.last) row.append(ui.button("Next", () => this.h.next(), { icon: "right" }));
    row.append(ui.button("Retry", () => this.h.retry(), { icon: "restart", ghost: true }), ui.button("Levels", () => this.h.levels(), { icon: "flag", ghost: true }));
    panel.append(row);
    this.modal.append(panel);
    this.show(this.modal);
  }

  showGameOver() {
    this.hud.classList.remove("on");
    this.modal.innerHTML = "";
    const panel = el("div", "panel gs-panel", `<h2>Out of hearts</h2><p>Every checkpoint you touch keeps your progress.</p>`);
    const row = el("div", "row");
    row.append(ui.button("Try again", () => this.h.retry(), { icon: "restart" }), ui.button("Levels", () => this.h.levels(), { icon: "flag", ghost: true }));
    panel.append(row);
    this.modal.append(panel);
    this.show(this.modal);
  }

  updateHud(hearts: number, maxHearts: number, coins: number, totalCoins: number, time: number, stars: boolean[]) {
    if (hearts !== this.lastHearts) {
      this.hearts.innerHTML = Array.from({ length: maxHearts }, (_, i) => ui.icon("heart").replace('class="gs-icon"', `class="gs-icon${i < hearts ? "" : " off"}"`)).join("");
      this.lastHearts = hearts;
    }
    this.coinChip.set(`${coins}/${totalCoins}`);
    this.timeChip.set(clock(time));
    const key = stars.map((s) => (s ? 1 : 0)).join("");
    if (key !== this.lastStars) {
      this.hudStars.innerHTML = stars.map((s) => ui.icon("star").replace('class="gs-icon"', `class="gs-icon${s ? " on" : ""}"`)).join("");
      this.lastStars = key;
    }
  }

  resetHud() {
    this.lastHearts = -1;
    this.lastStars = "";
  }

  toast(text: string) {
    const t = el("div", "toast", esc(text));
    this.toasts.append(t);
    setTimeout(() => t.remove(), 1650);
  }
}
