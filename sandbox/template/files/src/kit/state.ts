import { telemetry } from "./engine";
import type { Input } from "./input";
import { portal } from "./portal";

/**
 * Game flow: title -> playing <-> paused -> over/won -> (restart) playing.
 * Draws simple, styleable HTML screens over the canvas and handles the
 * usual keys: any key/click starts, Esc/P pauses, R or click restarts.
 *
 *   const flow = new GameFlow(input, { title: "Neon Drift", subtitle: "Beat 3 laps" });
 *   flow.on("start", () => level.reset());
 *   game.onUpdate((dt) => { flow.update(); if (flow.state !== "playing") return; ... });
 *   flow.gameOver("Score 120");   // or flow.win("New best!")
 */
export type FlowState = "title" | "playing" | "paused" | "over" | "won";

export type FlowOptions = {
  title: string;
  subtitle?: string;
  /** Lines like "WASD move", "Space jump" shown on the title screen. */
  controls?: string[];
  /** CSS for the overlay panel (match the game's art direction). */
  theme?: { font?: string; color?: string; accent?: string; panel?: string };
  /** Skip the title screen (start playing immediately). */
  autoStart?: boolean;
  /** R restarts the whole game while playing (default true). Turn off when R means "retry level". */
  restartInPlay?: boolean;
};

type Event = "start" | "pause" | "resume" | "over" | "won" | "restart";

export class GameFlow {
  state: FlowState = "title";
  private listeners = new Map<Event, Set<() => void>>();
  private readonly root: HTMLDivElement;
  private readonly heading: HTMLDivElement;
  private readonly body: HTMLDivElement;
  private readonly hint: HTMLDivElement;
  private armed = 0;
  private breaking = false;

  constructor(
    private readonly input: Input,
    private readonly options: FlowOptions,
  ) {
    const t = options.theme ?? {};
    this.root = document.createElement("div");
    this.root.className = "gs-flow";
    this.root.style.cssText = `position:fixed;inset:0;display:grid;place-items:center;z-index:30;pointer-events:none;font-family:${t.font ?? "system-ui, sans-serif"};color:${t.color ?? "#fff"};text-align:center`;
    const panel = document.createElement("div");
    panel.className = "gs-flow-panel";
    panel.style.cssText = `padding:28px 36px;border-radius:16px;background:${t.panel ?? "rgba(0,0,0,.45)"};backdrop-filter:blur(6px);max-width:min(560px,90vw)`;
    this.heading = document.createElement("div");
    this.heading.className = "gs-flow-title";
    this.heading.style.cssText = "font-size:clamp(28px,6vw,56px);font-weight:800;letter-spacing:.02em;line-height:1.05";
    this.body = document.createElement("div");
    this.body.className = "gs-flow-body";
    this.body.style.cssText = "margin-top:10px;font-size:clamp(14px,2.4vw,18px);opacity:.9;line-height:1.5";
    this.hint = document.createElement("div");
    this.hint.className = "gs-flow-hint";
    this.hint.style.cssText = `margin-top:18px;font-size:14px;font-weight:700;color:${t.accent ?? "#ffd23f"};animation:gs-blink 1.2s steps(2) infinite`;
    const style = document.createElement("style");
    style.textContent = "@keyframes gs-blink{50%{opacity:.35}}";
    panel.append(this.heading, this.body, this.hint);
    this.root.append(style, panel);
    document.body.appendChild(this.root);
    // Deferred so flow.on("start", ...) registered right after the constructor still fires.
    portal.on("pause", () => this.pause());
    queueMicrotask(() => portal.ready());
    if (options.autoStart) queueMicrotask(() => this.state === "title" && this.start());
    else this.show(options.title, [options.subtitle ?? "", ...(options.controls ?? [])].filter(Boolean).join("<br>"), "Press any key or tap to start");
  }

  on(event: Event, fn: () => void) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event)!.add(fn);
    return this;
  }

  private emit(event: Event) {
    this.listeners.get(event)?.forEach((fn) => fn());
  }

  private show(title: string, html: string, hint: string) {
    this.heading.textContent = title;
    this.body.innerHTML = html;
    this.hint.textContent = hint;
    this.root.style.display = "grid";
    // Ignore the input that opened this screen.
    this.armed = 2;
  }

  private hide() {
    this.root.style.display = "none";
  }

  private set(state: FlowState) {
    const was = this.state;
    this.state = state;
    telemetry().state = state;
    if (state === "playing" && was !== "playing") portal.gameplayStart();
    else if (was === "playing" && state !== "playing") portal.gameplayStop();
  }

  private afterBreak(next: () => void) {
    if (!portal.active) return next();
    this.breaking = true;
    this.hide();
    void portal.commercialBreak().then(() => {
      this.breaking = false;
      next();
    });
  }

  start() {
    this.hide();
    this.set("playing");
    this.emit("start");
  }

  pause() {
    if (this.state !== "playing") return;
    this.set("paused");
    this.show("Paused", "", "Press Esc or P to resume");
    this.emit("pause");
  }

  resume() {
    if (this.state !== "paused" || this.breaking) return;
    this.afterBreak(() => {
      this.hide();
      this.set("playing");
      this.emit("resume");
    });
  }

  gameOver(detail = "") {
    if (this.state === "over" || this.state === "won") return;
    this.set("over");
    this.show("Game over", detail, "Press R or tap to try again");
    this.emit("over");
  }

  win(detail = "") {
    if (this.state === "over" || this.state === "won") return;
    this.set("won");
    this.show("You win!", detail, "Press R or tap to play again");
    this.emit("won");
  }

  restart() {
    if (this.breaking) return;
    this.afterBreak(() => {
      this.hide();
      this.set("playing");
      this.emit("restart");
      this.emit("start");
    });
  }

  /** Call every frame BEFORE input.endFrame(). */
  update() {
    if (this.breaking) return;
    if (this.armed > 0) {
      this.armed--;
      return;
    }
    const i = this.input;
    switch (this.state) {
      case "title":
        if (i.anyPressed()) this.start();
        break;
      case "playing":
        if (i.pressed("pause")) this.pause();
        else if (this.options.restartInPlay !== false && i.pressed("restart")) this.restart();
        break;
      case "paused":
        if (i.pressed("pause")) this.resume();
        break;
      case "over":
      case "won":
        if (i.pressed("restart") || i.pressed("action") || i.pointer.pressed) this.restart();
        break;
    }
  }
}
