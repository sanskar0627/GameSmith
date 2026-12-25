import { assetUrl, isTouchDevice } from "../kit";
import type { PowerupKind } from "./config";
import type { MissionView } from "./missions";
import type { Save } from "./save";
import { THEME } from "./theme";

export type UiHandlers = {
  start(): void;
  pause(): void;
  resume(): void;
  restart(): void;
  home(): void;
  buySkin(id: string): void;
  equipSkin(id: string): void;
  buyBoard(): void;
  buyMagnet(): void;
  toggleMute(): boolean;
  click(): void;
};

export const BOARD_PRICE = 300;
export const magnetPrice = (level: number) => 400 + level * 350;
export const MAGNET_MAX = 5;

const u = THEME.ui;
const CSS = `
#rr { position: fixed; inset: 0; pointer-events: none; font-family: ${u.bodyFont}; color: ${u.text}; user-select: none; -webkit-user-select: none; -webkit-tap-highlight-color: transparent; z-index: 10; }
#rr * { box-sizing: border-box; }
#rr button { font: inherit; color: inherit; cursor: pointer; pointer-events: auto; border: 0; }
#rr .screen { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; opacity: 0; visibility: hidden; transition: opacity .25s ease, visibility 0s linear .25s;
  padding: calc(14px + env(safe-area-inset-top)) calc(14px + env(safe-area-inset-right)) calc(18px + env(safe-area-inset-bottom)) calc(14px + env(safe-area-inset-left)); }
#rr .screen.on { opacity: 1; visibility: visible; transition: opacity .25s ease; }
#rr .shade { background: linear-gradient(180deg, rgba(0,0,0,.35) 0%, rgba(0,0,0,0) 30%, rgba(0,0,0,0) 55%, rgba(0,0,0,.55) 100%); }
#rr .dim { background: rgba(6, 10, 24, .55); backdrop-filter: blur(3px); -webkit-backdrop-filter: blur(3px); pointer-events: auto; justify-content: center; }
#rr .logo { font-family: ${u.font}; font-size: clamp(46px, 11vmin, 112px); line-height: .95; text-align: center; letter-spacing: .01em; margin-top: clamp(24px, 9vh, 120px);
  color: ${u.logo[1]}; -webkit-text-stroke: clamp(2px, .55vmin, 5px) ${u.logoStroke}; paint-order: stroke fill;
  text-shadow: 0 .06em 0 ${u.logo[2]}, 0 .1em 0 ${u.logoStroke}, 0 .16em .2em rgba(0,0,0,.35); transform: rotate(-3deg); }
#rr .logo span { color: ${u.logo[0]}; }
#rr .tagline { margin-top: 14px; font-size: clamp(14px, 2.4vmin, 20px); font-weight: 700; text-align: center; max-width: 32ch; text-shadow: 0 2px 6px rgba(0,0,0,.55); }
#rr .spacer { flex: 1; }
#rr .chips { display: flex; gap: 10px; flex-wrap: wrap; justify-content: center; margin-bottom: 14px; }
#rr .chip { display: flex; align-items: center; gap: 8px; padding: 8px 14px; border-radius: 999px; background: ${u.panel}; border: 1px solid ${u.panelEdge}; font-weight: 800; font-size: clamp(13px, 2.1vmin, 17px); }
#rr .chip small { opacity: .7; font-weight: 700; text-transform: uppercase; letter-spacing: .06em; font-size: .78em; }
#rr .coin { width: 1.1em; height: 1.1em; border-radius: 50%; background: radial-gradient(circle at 35% 30%, #fff6c4 0 18%, ${u.coin} 40%, #c7861a 100%); box-shadow: inset 0 0 0 2px rgba(0,0,0,.18); flex: none; }
#rr .cta { font-family: ${u.font}; font-size: clamp(20px, 3.8vmin, 32px); padding: .55em 1.6em; border-radius: 999px; background: ${u.accent}; color: ${u.accentText}; box-shadow: 0 6px 0 rgba(0,0,0,.35), 0 0 0 4px rgba(255,255,255,.2); letter-spacing: .02em; }
#rr .pulse { animation: rr-pulse 1.3s ease-in-out infinite; }
@keyframes rr-pulse { 0%,100% { transform: scale(1); } 50% { transform: scale(1.06); } }
#rr .row { display: flex; gap: 10px; margin-top: 14px; flex-wrap: wrap; justify-content: center; }
#rr .btn { padding: 12px 20px; border-radius: 14px; background: ${u.panel}; border: 1px solid ${u.panelEdge}; font-weight: 800; font-size: clamp(14px, 2.2vmin, 18px); min-width: 120px; min-height: 48px; box-shadow: 0 4px 0 rgba(0,0,0,.3); }
#rr .btn:active, #rr .cta:active { transform: translateY(3px); box-shadow: 0 1px 0 rgba(0,0,0,.3); }
#rr .btn.primary { background: ${u.accent}; color: ${u.accentText}; border-color: transparent; }
#rr .hint { margin-top: 12px; font-size: clamp(12px, 1.8vmin, 15px); opacity: .85; text-align: center; text-shadow: 0 1px 4px rgba(0,0,0,.6); }
#rr .panel { width: min(440px, 100%); max-height: 100%; overflow: auto; background: ${u.panel}; border: 1px solid ${u.panelEdge}; border-radius: 22px; padding: clamp(16px, 3vmin, 26px); box-shadow: 0 20px 60px rgba(0,0,0,.45); text-align: center; }
#rr .panel h2 { margin: 0 0 6px; font-family: ${u.font}; font-size: clamp(26px, 5vmin, 40px); letter-spacing: .01em; }
#rr .big { font-family: ${u.font}; font-size: clamp(40px, 9vmin, 72px); line-height: 1; margin: 6px 0; }
#rr .ribbon { display: inline-block; padding: 4px 12px; border-radius: 8px; background: ${u.good}; color: #062b16; font-weight: 900; font-size: 14px; letter-spacing: .06em; text-transform: uppercase; }
#rr .stats { display: flex; justify-content: center; gap: 18px; margin: 10px 0 4px; font-weight: 800; }
#rr .stats div { display: flex; align-items: center; gap: 6px; }
#rr .mission { display: grid; grid-template-columns: 1fr auto; gap: 4px 10px; align-items: center; text-align: left; padding: 10px 12px; border-radius: 12px; background: rgba(255,255,255,.07); margin-top: 8px; font-weight: 700; font-size: 14px; }
#rr .mission.done { background: rgba(77,255,154,.14); }
#rr .bar { grid-column: 1 / -1; height: 6px; border-radius: 3px; background: rgba(255,255,255,.15); overflow: hidden; }
#rr .bar i { display: block; height: 100%; background: ${u.accent}; border-radius: 3px; }
#rr .hud { position: absolute; inset: 0; padding: calc(10px + env(safe-area-inset-top)) calc(12px + env(safe-area-inset-right)) 0 calc(12px + env(safe-area-inset-left)); display: none; }
#rr .hud.on { display: block; }
#rr .score { position: absolute; right: calc(12px + env(safe-area-inset-right)); top: calc(10px + env(safe-area-inset-top)); text-align: right; }
#rr .score b { display: block; font-family: ${u.font}; font-size: clamp(26px, 5.6vmin, 48px); line-height: 1; text-shadow: 0 3px 0 rgba(0,0,0,.35), 0 0 14px rgba(0,0,0,.25); font-variant-numeric: tabular-nums; }
#rr .score .coins { display: inline-flex; align-items: center; gap: 6px; margin-top: 6px; padding: 4px 10px; border-radius: 999px; background: rgba(0,0,0,.35); font-weight: 900; font-size: clamp(15px, 2.8vmin, 22px); font-variant-numeric: tabular-nums; }
#rr .mult { display: inline-block; margin-right: 6px; padding: 2px 8px; border-radius: 8px; background: ${u.accent}; color: ${u.accentText}; font-family: ${u.font}; font-size: clamp(13px, 2.4vmin, 18px); vertical-align: middle; transform: translateY(-4px); }
#rr .pause { position: absolute; left: calc(12px + env(safe-area-inset-left)); top: calc(10px + env(safe-area-inset-top)); width: 48px; height: 48px; border-radius: 14px; background: rgba(0,0,0,.35); display: grid; place-items: center; }
#rr .pause::before { content: ""; width: 14px; height: 16px; border-left: 5px solid #fff; border-right: 5px solid #fff; }
#rr .powers { position: absolute; left: calc(12px + env(safe-area-inset-left)); top: calc(68px + env(safe-area-inset-top)); display: flex; flex-direction: column; gap: 8px; }
#rr .power { display: flex; align-items: center; gap: 8px; padding: 6px 10px 6px 6px; border-radius: 12px; background: rgba(0,0,0,.4); font-weight: 800; font-size: 13px; min-width: 132px; }
#rr .power .dot { width: 26px; height: 26px; border-radius: 8px; flex: none; box-shadow: inset 0 -3px 0 rgba(0,0,0,.25); }
#rr .power .t { flex: 1; }
#rr .power .bar { height: 5px; margin-top: 4px; }
#rr .toasts { position: absolute; left: 0; right: 0; top: calc(22% + env(safe-area-inset-top)); display: flex; flex-direction: column; align-items: center; gap: 8px; }
#rr .toast { font-family: ${u.font}; font-size: clamp(16px, 3.2vmin, 26px); padding: 8px 18px; border-radius: 14px; background: rgba(0,0,0,.45); text-shadow: 0 2px 0 rgba(0,0,0,.4); animation: rr-toast 1.8s ease forwards; }
@keyframes rr-toast { 0% { opacity: 0; transform: translateY(10px) scale(.9); } 12% { opacity: 1; transform: none; } 80% { opacity: 1; } 100% { opacity: 0; transform: translateY(-10px); } }
#rr .tabs { display: flex; gap: 6px; margin: 8px 0 12px; padding: 4px; border-radius: 12px; background: rgba(0,0,0,.25); }
#rr .tabs button { flex: 1; padding: 9px; border-radius: 9px; font-weight: 800; background: transparent; }
#rr .tabs button.on { background: rgba(255,255,255,.16); }
#rr .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: 10px; }
#rr .card { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 10px; border-radius: 14px; background: rgba(255,255,255,.07); border: 2px solid transparent; font-weight: 800; }
#rr .card.on { border-color: ${u.accent}; }
#rr .card img { width: 84px; height: 84px; object-fit: contain; filter: drop-shadow(0 4px 6px rgba(0,0,0,.4)); }
#rr .card .btn { min-width: 0; width: 100%; padding: 8px; min-height: 38px; font-size: 14px; display: flex; align-items: center; justify-content: center; gap: 6px; }
#rr .card .btn[disabled] { opacity: .45; cursor: default; }
#rr .card p { margin: 0; font-size: 12px; opacity: .8; font-weight: 700; }
#rr .ico { width: 84px; height: 84px; border-radius: 22px; display: grid; place-items: center; box-shadow: inset 0 -6px 0 rgba(0,0,0,.25); }
#rr .ico i { display: block; width: 50px; height: 14px; }
@media (min-aspect-ratio: 11/10) {
  #rr .title { align-items: flex-start; padding-left: calc(6vw + env(safe-area-inset-left)); }
  #rr .title .logo { margin-left: 2vw; }
  #rr .title .tagline, #rr .title .hint { text-align: left; }
  #rr .title .chips, #rr .title .row { justify-content: flex-start; }
}
#rr .top { position: absolute; left: 0; right: 0; top: calc(12px + env(safe-area-inset-top)); display: flex; justify-content: center; }
#rr .screen.on .panel { animation: rr-rise .42s cubic-bezier(.2,.9,.3,1.25) both; }
#rr .screen.on .panel .row > * { animation: rr-rise .38s cubic-bezier(.2,.9,.3,1.25) both; }
#rr .screen.on .panel .row > *:nth-child(2) { animation-delay: .05s; }
#rr .screen.on .panel .row > *:nth-child(3) { animation-delay: .1s; }
#rr .screen.on .big { animation: rr-pop .5s cubic-bezier(.2,.9,.3,1.4) .12s both; }
#rr .title.on .logo { animation: rr-drop .7s cubic-bezier(.2,.9,.3,1.3) both; }
#rr .title.on .tagline { animation: rr-rise .5s ease .2s both; }
#rr .title.on .cta { animation: rr-rise .45s cubic-bezier(.2,.9,.3,1.25) .3s both, rr-pulse 1.3s ease-in-out .9s infinite; }
#rr .hud.on .score, #rr .hud.on .pause { animation: rr-slide .35s cubic-bezier(.2,.9,.3,1.2) both; }
#rr .score b.bump, #rr .score .coins.bump { animation: rr-bump .3s ease-out; }
#rr .combo { position: absolute; right: calc(12px + env(safe-area-inset-right)); top: calc(104px + env(safe-area-inset-top)); display: flex; flex-direction: column; align-items: flex-end; gap: 4px; opacity: 0; transform: translateX(16px); transition: opacity .18s ease, transform .18s ease; }
#rr .combo.on { opacity: 1; transform: none; }
#rr .combo b { font-family: ${u.font}; font-size: clamp(18px, 3.4vmin, 28px); color: ${u.coin}; -webkit-text-stroke: 3px rgba(0,0,0,.5); paint-order: stroke fill; }
#rr .combo i { display: block; width: 84px; height: 5px; border-radius: 3px; background: rgba(0,0,0,.35); overflow: hidden; }
#rr .combo i::after { content: ""; display: block; height: 100%; width: var(--live, 100%); background: ${u.coin}; }
#rr .count { position: absolute; inset: 0; display: grid; place-items: center; pointer-events: none; font-family: ${u.font}; font-size: clamp(80px, 22vmin, 180px); color: ${u.logo[1]}; -webkit-text-stroke: 6px ${u.logoStroke}; paint-order: stroke fill; text-shadow: 0 8px 0 rgba(0,0,0,.3); }
#rr .count span { animation: rr-count .3s cubic-bezier(.2,.9,.3,1.4) both; }
@keyframes rr-rise { from { opacity: 0; transform: translateY(18px) scale(.96); } to { opacity: 1; transform: none; } }
@keyframes rr-drop { 0% { opacity: 0; transform: translateY(-40px) rotate(-3deg) scale(.9); } 100% { opacity: 1; transform: rotate(-3deg); } }
@keyframes rr-pop { 0% { opacity: 0; transform: scale(.4); } 100% { opacity: 1; transform: none; } }
@keyframes rr-slide { from { opacity: 0; transform: translateY(-14px); } to { opacity: 1; transform: none; } }
@keyframes rr-bump { 0% { transform: scale(1); } 35% { transform: scale(1.22); } 100% { transform: scale(1); } }
@keyframes rr-count { 0% { opacity: 0; transform: scale(1.8); } 100% { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) { #rr *, #rr *::after { animation: none !important; transition: none !important; } }
`;

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", html = ""): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html;
  return e;
};

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const fmt = (n: number) => Math.floor(n).toLocaleString();
const COIN = '<span class="coin"></span>';

export class Ui {
  private root = el("div");
  private title = el("div", "screen shade title");
  private hud = el("div", "hud");
  private paused = el("div", "screen dim");
  private over = el("div", "screen dim");
  private modal = el("div", "screen dim");
  private toasts = el("div", "toasts");
  private scoreEl = el("b");
  private coinEl = el("span");
  private multEl = el("span", "mult");
  private powers = el("div", "powers");
  private comboEl = el("div", "combo", "<b></b><i></i>");
  private countEl = el("div", "count");
  private coinsWrap: HTMLElement | null = null;
  private comboShown = 0;
  private countShown: number | null = null;
  private powerEls = new Map<PowerupKind | "board", HTMLElement>();
  private cta = el("button", "cta");
  private titleChips = el("div", "chips");
  private lastScore = -1;
  private lastCoins = -1;
  ready = false;

  constructor(
    private save: Save,
    private h: UiHandlers,
    private missions: () => MissionView[],
  ) {
    const style = el("style");
    style.textContent = CSS;
    document.head.appendChild(style);
    this.root.id = "rr";
    document.body.appendChild(this.root);

    const touch = isTouchDevice();
    const [first, ...rest] = THEME.title.split(" ");
    this.title.append(el("div", "logo", rest.length ? `<span>${esc(first!)}</span><br>${esc(rest.join(" "))}` : esc(THEME.title)), el("div", "tagline", esc(THEME.tagline)), el("div", "spacer"), this.titleChips);
    this.cta.textContent = "Loading...";
    this.cta.addEventListener("click", (e) => {
      e.stopPropagation();
      if (this.ready) h.start();
    });
    const titleRow = el("div", "row");
    titleRow.append(this.button("Missions", () => this.showMissions()), this.button("Shop", () => this.showShop()));
    this.title.append(
      this.cta,
      titleRow,
      el(
        "div",
        "hint",
        touch ? "Swipe left, right, up to jump, down to roll. Double tap for a hoverboard." : "Arrows or WASD to move, jump and roll. B for a hoverboard. P to pause.",
      ),
    );
    this.title.style.pointerEvents = "auto";
    this.title.addEventListener("click", (e) => {
      if ((e.target as HTMLElement).closest("button") || !this.ready) return;
      h.start();
    });

    const pause = el("button", "pause");
    pause.setAttribute("aria-label", "Pause");
    pause.addEventListener("click", (e) => {
      e.stopPropagation();
      h.pause();
    });
    const score = el("div", "score");
    const coins = el("span", "coins", COIN);
    coins.append(this.coinEl);
    this.coinsWrap = coins;
    score.append(this.multEl, this.scoreEl, coins);
    this.hud.append(pause, this.powers, score, this.comboEl, this.toasts, this.countEl);

    this.root.append(this.title, this.hud, this.paused, this.over, this.modal);
    this.refreshTitle();
  }

  private button(label: string, onClick: () => void, cls = "btn") {
    const b = el("button", cls);
    b.innerHTML = label;
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      this.h.click();
      onClick();
    });
    return b;
  }

  private show(screen: HTMLElement | null) {
    for (const s of [this.title, this.paused, this.over, this.modal]) s.classList.toggle("on", s === screen);
  }

  setReady() {
    this.ready = true;
    this.cta.textContent = isTouchDevice() ? "Tap to run" : "Press space to run";
    this.cta.classList.add("pulse");
  }

  refreshTitle() {
    this.titleChips.innerHTML = `<div class="chip"><small>Best</small> ${fmt(this.save.best)}</div><div class="chip">${COIN} ${fmt(this.save.coins)}</div><div class="chip"><small>Multiplier</small> x${this.save.level + 1}</div>`;
  }

  showTitle() {
    this.refreshTitle();
    this.hud.classList.remove("on");
    this.show(this.title);
  }

  showHud() {
    this.hud.classList.add("on");
    this.show(null);
  }

  showPause() {
    this.paused.innerHTML = "";
    const panel = el("div", "panel", "<h2>Paused</h2>");
    const row = el("div", "row");
    row.append(
      this.button("Resume", () => this.h.resume(), "btn primary"),
      this.button("Restart", () => this.h.restart()),
    );
    const row2 = el("div", "row");
    const mute = this.button(this.muteLabel(), () => (mute.innerHTML = this.muteLabel(this.h.toggleMute())));
    row2.append(mute, this.button("Home", () => this.h.home()));
    panel.append(this.missionList(), row, row2);
    this.paused.append(panel);
    this.show(this.paused);
  }

  private muteLabel(muted?: boolean) {
    const m = muted ?? (() => { try { return typeof localStorage !== "undefined" && localStorage.getItem("gs-muted") === "1"; } catch { return false; } })();
    return m ? "Sound off" : "Sound on";
  }

  showOver(result: { reason: string; score: number; coins: number; distance: number; best: boolean }) {
    this.hud.classList.remove("on");
    this.over.innerHTML = "";
    const panel = el(
      "div",
      "panel",
      `<h2>${esc(result.reason)}</h2>${result.best ? '<span class="ribbon">New best!</span>' : `<div class="hint" style="margin:0">Best ${fmt(this.save.best)}</div>`}
      <div class="big">${fmt(result.score)}</div>
      <div class="stats"><div>${COIN} +${fmt(result.coins)}</div><div>${fmt(result.distance)} m</div><div>x${this.save.level + 1}</div></div>`,
    );
    const row = el("div", "row");
    row.append(this.button("Run again", () => this.h.restart(), "btn primary"), this.button("Shop", () => this.showShop(() => this.showOver(result))), this.button("Home", () => this.h.home()));
    panel.append(this.missionList(), row);
    this.over.append(panel);
    this.show(this.over);
  }

  private missionList() {
    const wrap = el("div");
    wrap.style.marginTop = "10px";
    for (const m of this.missions()) {
      const row = el("div", `mission${m.done ? " done" : ""}`, `<span>${esc(m.text)}</span><span>${m.done ? "Done" : `${fmt(m.progress)}/${fmt(m.goal)}`}</span><div class="bar"><i style="width:${(100 * m.progress) / m.goal}%"></i></div>`);
      wrap.append(row);
    }
    return wrap;
  }

  showMissions(back = () => this.showTitle()) {
    this.modal.innerHTML = "";
    const panel = el("div", "panel", `<h2>Missions</h2><div class="hint" style="margin:0">Finish all three to raise your multiplier to x${this.save.level + 2}.</div>`);
    const row = el("div", "row");
    row.append(this.button("Back", back, "btn primary"));
    panel.append(this.missionList(), row);
    this.modal.append(panel);
    this.show(this.modal);
  }

  showShop(back = () => this.showTitle(), tab: "skins" | "items" = "skins") {
    const s = this.save;
    this.modal.innerHTML = "";
    const panel = el("div", "panel", `<h2>Shop</h2><div class="chips" style="margin:4px 0 0"><div class="chip">${COIN} ${fmt(s.coins)}</div></div>`);
    const tabs = el("div", "tabs");
    const skinsTab = this.button("Runners", () => this.showShop(back, "skins"));
    const itemsTab = this.button("Boards and upgrades", () => this.showShop(back, "items"));
    skinsTab.className = tab === "skins" ? "on" : "";
    itemsTab.className = tab === "items" ? "on" : "";
    tabs.append(skinsTab, itemsTab);
    const grid = el("div", "grid");
    const refresh = () => this.showShop(back, tab);
    if (tab === "skins") {
      for (const skin of THEME.skins) {
        const owned = s.owned.includes(skin.id);
        const card = el("div", `card${s.skin === skin.id ? " on" : ""}`, `<img alt="" src="${assetUrl(skin.model, "thumb")}"><span>${esc(skin.name)}</span>`);
        const label = s.skin === skin.id ? "Running" : owned ? "Use" : `${COIN} ${fmt(skin.price)}`;
        const b = this.button(label, () => {
          if (owned) this.h.equipSkin(skin.id);
          else this.h.buySkin(skin.id);
          refresh();
        });
        if (s.skin === skin.id || (!owned && s.coins < skin.price)) b.setAttribute("disabled", "");
        card.append(b);
        grid.append(card);
      }
    } else {
      const board = el("div", "card", `<div class="ico" style="background:${THEME.board.color}"><i style="border-radius:20px;background:${THEME.board.glow}"></i></div><span>${esc(THEME.words.board)}</span><p>Saves you from one crash. You have ${s.boards}.</p>`);
      const bb = this.button(`${COIN} ${BOARD_PRICE}`, () => {
        this.h.buyBoard();
        refresh();
      });
      if (s.coins < BOARD_PRICE) bb.setAttribute("disabled", "");
      board.append(bb);
      const level = s.magnetLevel;
      const magnet = el("div", "card", `<div class="ico" style="background:${THEME.powerups.magnet.color}"><i style="width:34px;height:34px;border-radius:0 0 18px 18px;background:transparent;border:9px solid #fff;border-top:0"></i></div><span>Magnet</span><p>Lasts longer. Level ${level}/${MAGNET_MAX}.</p>`);
      const mb = this.button(level >= MAGNET_MAX ? "Maxed" : `${COIN} ${fmt(magnetPrice(level))}`, () => {
        this.h.buyMagnet();
        refresh();
      });
      if (level >= MAGNET_MAX || s.coins < magnetPrice(level)) mb.setAttribute("disabled", "");
      magnet.append(mb);
      grid.append(board, magnet);
    }
    const row = el("div", "row");
    row.append(this.button("Back", back, "btn primary"));
    panel.append(tabs, grid, row);
    this.modal.append(panel);
    this.show(this.modal);
  }

  updateHud(score: number, coins: number, multiplier: number) {
    const sc = Math.floor(score);
    if (sc !== this.lastScore) {
      this.lastScore = sc;
      this.scoreEl.textContent = sc.toLocaleString();
    }
    if (coins !== this.lastCoins) {
      this.lastCoins = coins;
      this.coinEl.textContent = coins.toLocaleString();
    }
    const m = `x${multiplier}`;
    if (this.multEl.textContent !== m) this.multEl.textContent = m;
  }

  private bump(node: HTMLElement | null) {
    if (!node) return;
    node.classList.remove("bump");
    void node.offsetWidth;
    node.classList.add("bump");
  }

  bumpCoins() {
    this.bump(this.coinsWrap);
    this.bump(this.scoreEl);
  }

  setCombo(count: number, live: number) {
    if (count !== this.comboShown) {
      this.comboShown = count;
      this.comboEl.classList.toggle("on", count > 0);
      if (count > 0) (this.comboEl.firstElementChild as HTMLElement).textContent = `${count} streak`;
    }
    if (count > 0) this.comboEl.style.setProperty("--live", `${Math.round(live * 100)}%`);
  }

  countdown(n: number | null) {
    if (n === this.countShown) return;
    this.countShown = n;
    this.countEl.innerHTML = n === null ? "" : `<span>${n}</span>`;
  }

  setPower(kind: PowerupKind | "board", remaining: number, total: number) {
    let chip = this.powerEls.get(kind);
    if (remaining <= 0) {
      chip?.remove();
      this.powerEls.delete(kind);
      return;
    }
    if (!chip) {
      const color = kind === "board" ? THEME.board.color : THEME.powerups[kind].color;
      const label = kind === "board" ? THEME.words.board : THEME.powerups[kind].label;
      chip = el("div", "power", `<span class="dot" style="background:${color}"></span><span class="t">${esc(label)}<div class="bar"><i></i></div></span>`);
      this.powers.append(chip);
      this.powerEls.set(kind, chip);
    }
    (chip.querySelector(".bar i") as HTMLElement).style.width = `${Math.max(0, Math.min(1, remaining / total)) * 100}%`;
  }

  clearPowers() {
    for (const chip of this.powerEls.values()) chip.remove();
    this.powerEls.clear();
  }

  toast(text: string) {
    const t = el("div", "toast", esc(text));
    this.toasts.append(t);
    setTimeout(() => t.remove(), 1900);
  }
}
