import { createGame, telemetry, type Game, type GameOptions } from "../src/kit";

/** createGame for showcases: `?noauto` turns auto quality off (steady screenshots). */
export function exampleGame(options: GameOptions = {}): Game {
  const game = createGame({ ...options, autoQuality: !new URLSearchParams(location.search).has("noauto") });
  (window as unknown as { __game: Game }).__game = game;
  return game;
}

/** Small corner label naming the showcase, the tier and live fps (examples only). */
export function showcaseLabel(game: Game, title: string, lines: () => string[] = () => []) {
  const el = document.createElement("div");
  el.className = "gs-panel gs-ui";
  el.style.cssText = "position:fixed;right:max(12px,env(safe-area-inset-right));bottom:max(12px,env(safe-area-inset-bottom));padding:10px 14px;font:600 12px/1.45 ui-monospace,Menlo,monospace;color:#fff;z-index:50;pointer-events:none;max-width:60vw;background:rgba(10,10,20,.55);border-radius:12px;backdrop-filter:blur(8px)";
  document.body.appendChild(el);
  let acc = 0;
  // Count every pass of a frame, not just the last one.
  game.renderer.info.autoReset = false;
  let calls = 0;
  let triangles = 0;
  game.onUpdate((dt) => {
    calls = game.renderer.info.render.calls;
    triangles = game.renderer.info.render.triangles;
    game.renderer.info.reset();
    acc += dt;
    if (acc < 0.25) return;
    acc = 0;
    const t = telemetry();
    t.data.drawCalls = calls;
    const info = { calls, triangles };
    el.innerHTML = [`<b>${title}</b>`, `${t.fps || "…"} fps · ${game.quality} · ${info.calls} draws · ${(info.triangles / 1000).toFixed(0)}k tris`, ...lines()].join("<br>");
  });
}

/** Seconds since load, for scripted demo motion. */
export const clock = () => performance.now() / 1000;
