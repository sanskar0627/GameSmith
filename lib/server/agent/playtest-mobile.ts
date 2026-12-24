import "server-only";

import { launchLockedChrome } from "@/lib/server/chrome";
import type { MobilePlaytestCheck, MobilePlaytestResult } from "@/lib/ship/types";

/**
 * Automated mobile playtest: loads a game in a phone-sized viewport with
 * touch emulation, taps it, hides it, and checks what a store reviewer (and
 * a player) would notice. Two parts:
 *
 * - `PROBE_SCRIPT` runs in the page before the game and records facts
 *   (listeners, errors, frames, viewport meta, audio contexts).
 * - `evaluateMobilePlaytest(observation)` is a pure function from those facts
 *   to pass/fail checks. Unit tested in tests/playtest-mobile.test.ts.
 *
 * `runMobilePlaytest` drives Chrome (playwright-core) and returns the result;
 * the playtester and the ship jobs call it.
 */

export type MobileObservation = {
  viewport: { width: number; height: number };
  errors: string[];
  /** Event types the game registered listeners for (window, document, canvas, elements). */
  listeners: string[];
  viewportMeta: string | null;
  /** Page uses env(safe-area-inset-*) in any style. */
  usesSafeArea: boolean;
  /** Frames rendered per second over the sample window. */
  fps: number;
  /** Scroll size vs viewport (overflow means the page scrolls or zooms). */
  scrollWidth: number;
  scrollHeight: number;
  /** Largest canvas as a fraction of the viewport area. */
  canvasCoverage: number;
  /** The screen changed after tapping the middle (pixels or DOM). */
  respondedToTap: boolean;
  /** visibilitychange fired a pause (frames stopped or a listener existed). */
  pausesWhenHidden: boolean;
  /** Smallest font size (px) of visible text. Null when there is no visible text. */
  minFontPx: number | null;
  /** Interactive elements smaller than 44x44 CSS px. */
  smallTargets: string[];
  /** Visible text at load. */
  visibleText: string;
  /** Text anywhere in the DOM or in the game's own scripts (to find restart/pause screens that aren't open yet). */
  sourceText: string;
  audioContexts: number;
};

/** Injected with addInitScript before any game code runs. Plain ES2020, no imports. */
export const PROBE_SCRIPT = `(() => {
  const probe = (window.__gsProbe = { listeners: [], errors: [], frames: 0, audio: 0 });
  const record = (type) => { if (!probe.listeners.includes(type)) probe.listeners.push(type); };
  const add = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (type, fn, opts) { try { record(String(type)); } catch {} return add.call(this, type, fn, opts); };
  for (const name of ["onpointerdown","ontouchstart","onclick","onmousedown","onmouseover","onkeydown"]) {
    for (const target of [window, document]) {
      try {
        const desc = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(target), name);
        if (desc && desc.set) Object.defineProperty(target, name, { configurable: true, get: desc.get, set(v) { record(name.slice(2)); desc.set.call(this, v); } });
      } catch {}
    }
  }
  addEventListener("error", (e) => probe.errors.push(String(e.message || (e.error && e.error.message) || "error").slice(0, 300)));
  addEventListener("unhandledrejection", (e) => probe.errors.push(String((e.reason && e.reason.message) || e.reason).slice(0, 300)));
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (cb) => raf((t) => { probe.frames++; cb(t); });
  const A = window.AudioContext;
  if (A) window.AudioContext = class extends A { constructor(o) { super(o); probe.audio++; } };
})();`;

/** Collected in the page after load (passed to page.evaluate). */
export const COLLECT_SCRIPT = `(() => {
  const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none" && Number(s.opacity) > 0.05; };
  let minFont = null; let text = "";
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode; const t = (node.textContent || "").trim(); const el = node.parentElement;
    if (!t || !el || !vis(el)) continue;
    text += " " + t;
    const size = parseFloat(getComputedStyle(el).fontSize);
    if (size && (minFont === null || size < minFont)) minFont = size;
  }
  const small = [];
  for (const el of document.querySelectorAll("button, a[href], [role=button], input, select")) {
    if (!vis(el)) continue; const r = el.getBoundingClientRect();
    if (r.width < 44 || r.height < 44) small.push((el.getAttribute("aria-label") || el.textContent || el.tagName).trim().slice(0, 40) + " (" + Math.round(r.width) + "x" + Math.round(r.height) + ")");
  }
  let coverage = 0;
  for (const c of document.querySelectorAll("canvas")) { const r = c.getBoundingClientRect(); coverage = Math.max(coverage, (r.width * r.height) / (innerWidth * innerHeight)); }
  let safe = false;
  try { for (const sheet of document.styleSheets) { for (const rule of sheet.cssRules) { if (rule.cssText.includes("safe-area-inset")) { safe = true; break; } } if (safe) break; } } catch {}
  if (!safe) for (const el of document.querySelectorAll("[style]")) if ((el.getAttribute("style") || "").includes("safe-area-inset")) { safe = true; break; }
  const meta = document.querySelector('meta[name="viewport"]');
  return {
    viewport: { width: innerWidth, height: innerHeight },
    errors: window.__gsProbe.errors.slice(0, 20),
    listeners: window.__gsProbe.listeners.slice(),
    viewportMeta: meta ? meta.getAttribute("content") : null,
    usesSafeArea: safe,
    scrollWidth: document.documentElement.scrollWidth,
    scrollHeight: document.documentElement.scrollHeight,
    canvasCoverage: Math.round(coverage * 100) / 100,
    minFontPx: minFont,
    smallTargets: small.slice(0, 10),
    visibleText: text.trim().slice(0, 2000),
    domText: (document.body.innerText || "").slice(0, 4000),
    audioContexts: window.__gsProbe.audio,
  };
})()`;

const TOUCH_EVENTS = ["pointerdown", "pointerup", "touchstart", "touchend", "click"];
const HOVER_EVENTS = ["mouseover", "mouseenter", "mousemove", "mouseout", "mouseleave"];

/** Pure: facts in, checks out. Blocking checks decide `ok`. */
export function evaluateMobilePlaytest(o: MobileObservation, gameVersion = 0, at = new Date()): MobilePlaytestResult {
  const checks: MobilePlaytestCheck[] = [];
  const add = (id: string, label: string, ok: boolean, blocking: boolean, detail?: string) => checks.push({ id, label, ok, blocking, detail });
  const has = (types: string[]) => types.some((t) => o.listeners.includes(t));

  add(
    "console-errors",
    "No errors while loading and playing",
    o.errors.length === 0,
    true,
    o.errors.length ? `${o.errors.length} error(s): ${o.errors.slice(0, 2).join(" | ")}` : undefined,
  );
  add("touch-input", "Listens for touch or pointer input", has(TOUCH_EVENTS), true, has(TOUCH_EVENTS) ? undefined : "Only keyboard input was found. Phones have no keyboard.");
  add("responds-to-tap", "Reacts when the screen is tapped", o.respondedToTap, true, o.respondedToTap ? undefined : "Tapping the middle of the screen changed nothing.");
  const hoverOnly = has(HOVER_EVENTS) && !has(["pointermove", "pointerdown", "touchmove", "touchstart"]);
  add("no-hover-only", "Nothing depends on hovering", !hoverOnly, false, hoverOnly ? "Mouse hover listeners without touch equivalents." : undefined);
  const fits = o.scrollWidth <= o.viewport.width + 1 && o.scrollHeight <= o.viewport.height + 1;
  add("fits-screen", "Fits the screen without scrolling", fits, true, fits ? undefined : `Page is ${o.scrollWidth}x${o.scrollHeight} on a ${o.viewport.width}x${o.viewport.height} screen.`);
  add("fills-screen", "The game fills the screen", o.canvasCoverage >= 0.9, false, o.canvasCoverage >= 0.9 ? undefined : `The canvas covers ${Math.round(o.canvasCoverage * 100)}% of the screen.`);
  const noZoom = Boolean(o.viewportMeta && /user-scalable\s*=\s*no|maximum-scale\s*=\s*1(\.0)?\b/.test(o.viewportMeta));
  add("no-zoom", "Pinch and double-tap don't zoom the page", noZoom, false, noZoom ? undefined : "Call setupMobile() from the kit.");
  const safe = o.usesSafeArea || Boolean(o.viewportMeta?.includes("viewport-fit=cover"));
  add("safe-area", "Keeps the HUD clear of notches", safe, false, safe ? undefined : "No safe-area insets used.");
  add("pause-hidden", "Pauses when the app goes to the background", o.pausesWhenHidden, true, o.pausesWhenHidden ? undefined : "The game keeps running when hidden (battery drain, lost progress).");
  // Headless Chrome renders on the CPU, so this threshold is a floor, not the phone's real frame rate.
  add("frame-rate", "Runs smoothly", o.fps >= 24, false, `${Math.round(o.fps)} fps in the test browser (software rendering).`);
  const readable = o.minFontPx === null || o.minFontPx >= 12;
  add("readable-text", "HUD text is readable on a phone", readable, false, readable ? undefined : `Smallest text is ${o.minFontPx}px; use 12px or more.`);
  add("touch-targets", "Buttons are big enough for thumbs", o.smallTargets.length === 0, false, o.smallTargets.length ? `Too small: ${o.smallTargets.slice(0, 3).join(", ")}` : undefined);
  const all = `${o.visibleText}\n${o.sourceText}`;
  add("start-screen", "Has a start screen", /\b(tap|touch|click|press)\b[^.\n]{0,20}\b(to )?(play|start|begin)\b|\bstart\b|\bplay\b/i.test(o.visibleText), false);
  add("pause", "Has a pause button", /aria-label=["']?pause|\bpause\b|pauseButton/i.test(all), false);
  add("restart", "Has restart or play again", /\b(restart|play again|try again|retry|replay)\b/i.test(all), false);

  const ok = checks.every((c) => !c.blocking || c.ok);
  return { ok, at: at.toISOString(), gameVersion, viewport: o.viewport, checks };
}

/* --- Driving Chrome ------------------------------------------------------- */

export type RunOptions = {
  /** Chrome or Chromium binary (PLAYTEST_CHROME_PATH). */
  executablePath: string;
  orientation?: "portrait" | "landscape" | "both";
  /** Extra text from the game's scripts, for restart/pause detection. */
  sourceText?: string;
  timeoutMs?: number;
};

/** Loads `url` as a phone (touch, 3x), plays it briefly and evaluates. */
export async function runMobilePlaytest(url: string, gameVersion: number, options: RunOptions): Promise<MobilePlaytestResult> {
  const landscape = options.orientation === "landscape";
  const viewport = landscape ? { width: 640, height: 360 } : { width: 360, height: 640 };
  // The page may only reach the build server it was loaded from (lib/server/chrome.ts).
  const browser = await launchLockedChrome({
    executablePath: options.executablePath,
    url,
    extraArgs: ["--autoplay-policy=user-gesture-required"],
    sandbox: "off",
  });
  try {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
    await context.addInitScript(PROBE_SCRIPT);
    const page = await context.newPage();
    // Scripts go to the page as strings: bundlers rewrite functions (helpers like __name) that don't exist there.
    const consoleErrors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text().slice(0, 300));
    });
    page.on("pageerror", (error) => consoleErrors.push(String(error.message).slice(0, 300)));
    await page.goto(url, { waitUntil: "load", timeout: options.timeoutMs ?? 30_000 });
    await page.waitForTimeout(2500);

    const frames = async () => Number(await page.evaluate("window.__gsProbe.frames"));
    const f0 = await frames();
    await page.waitForTimeout(2000);
    const fps = ((await frames()) - f0) / 2;

    const domSize = "document.body.innerHTML.length";
    const before = await page.screenshot({ type: "png" });
    const domBefore = await page.evaluate(domSize);
    await page.touchscreen.tap(viewport.width / 2, viewport.height / 2);
    await page.waitForTimeout(1200);
    await page.touchscreen.tap(viewport.width / 2, viewport.height * 0.7);
    await page.waitForTimeout(800);
    const after = await page.screenshot({ type: "png" });
    const domAfter = await page.evaluate(domSize);
    const respondedToTap = domBefore !== domAfter || !before.equals(after);

    const collected = (await page.evaluate(COLLECT_SCRIPT)) as Omit<MobileObservation, "fps" | "respondedToTap" | "pausesWhenHidden" | "sourceText"> & { domText: string };
    collected.errors = [...new Set([...collected.errors, ...consoleErrors])].slice(0, 20);

    // Hide the page: a game that pauses listens for visibilitychange (or pagehide).
    await page.evaluate(`(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
      Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
      document.dispatchEvent(new Event("visibilitychange"));
    })()`);
    const pausesWhenHidden = collected.listeners.includes("visibilitychange") || collected.listeners.includes("pagehide");

    return evaluateMobilePlaytest(
      {
        ...collected,
        fps,
        respondedToTap,
        pausesWhenHidden,
        sourceText: `${collected.domText}\n${(options.sourceText ?? "").slice(0, 400_000)}`,
      },
      gameVersion,
    );
  } finally {
    await browser.close();
  }
}
