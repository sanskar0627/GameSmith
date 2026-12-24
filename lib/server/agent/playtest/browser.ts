import "server-only";

import { existsSync } from "node:fs";

import type { Browser, Page } from "playwright-core";

import type { Observation, TelemetrySnapshot } from "./analysis";
import { decodePng, imageDiff, imageStats } from "./png";

/**
 * Plays a game headlessly in Chrome and records what happened: errors,
 * failed and blocked requests, frame timing, screenshots before and while
 * holding the plan's controls, and the kit's window.__gamesmith telemetry.
 *
 * Generated code runs here, outside the sandbox, so the browser may only
 * talk to the preview URL: every other request is aborted, other-origin
 * WebSockets are closed, and Chrome itself is pointed at a dead proxy with
 * only the preview host bypassed (defence in depth).
 */

export type BrowserPlaytestOptions = {
  url: string;
  chromePath: string;
  /** Playwright key codes, or "pointer" for mouse aim/click. */
  inputs: string[];
  timeoutMs?: number;
  viewport?: { width: number; height: number };
};

export type BrowserPlaytestResult = {
  observation: Omit<Observation, "typecheck">;
  /** PNG after the game started, and while holding inputs. */
  screenshots: { started: Buffer | null; input: Buffer | null };
  /** Small JPEG data URL for the chat. */
  thumbnail: string | null;
  durationMs: number;
};

const INIT = `(() => {
  const t = (window.__gsPlaytest = { errors: [], frames: [] });
  addEventListener("message", (e) => {
    const d = e.data;
    if (d && d.type === "gamesmith:error") t.errors.push(String(d.message || "Unknown error") + (d.stack ? "\\n" + String(d.stack).slice(0, 800) : ""));
  });
  const AC = window.AudioContext;
  t.audio = 0;
  if (AC) window.AudioContext = class extends AC { constructor(...a) { super(...a); t.audio++; } };
  const tick = (now) => { if (t.frames.length < 2000) t.frames.push(now); requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  // Players see the game in sandboxed iframes (opaque origin) where reading storage throws.
  // Do the same here, so a game that would crash for players fails its playtest too.
  for (const name of ["localStorage", "sessionStorage"]) {
    try {
      Object.defineProperty(window, name, { configurable: true, get() { throw new DOMException("The document is sandboxed and lacks the 'allow-same-origin' flag.", "SecurityError"); } });
    } catch {}
  }
})();`;

export function findChrome(configured?: string): string | null {
  const candidates = [configured, "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"];
  for (const c of candidates) if (c && existsSync(c)) return c;
  return null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function frameStats(frames: number[]): { median: number; p95: number } | null {
  if (frames.length < 3) return null;
  const deltas = frames.slice(1).map((f, i) => f - frames[i]!).sort((a, b) => a - b);
  return { median: deltas[Math.floor(deltas.length / 2)]!, p95: deltas[Math.min(deltas.length - 1, Math.floor(deltas.length * 0.95))]! };
}

async function telemetry(page: Page): Promise<TelemetrySnapshot> {
  return page
    .evaluate(() => {
      const t = (window as unknown as { __gamesmith?: Record<string, unknown> }).__gamesmith;
      return t ? JSON.parse(JSON.stringify({ state: t.state, score: t.score, frames: t.frames, fps: t.fps, data: t.data })) : null;
    })
    .catch(() => null);
}

async function shot(page: Page): Promise<Buffer | null> {
  return page.screenshot({ type: "png", timeout: 15_000 }).catch(() => null);
}

export async function playInBrowser(options: BrowserPlaytestOptions): Promise<BrowserPlaytestResult> {
  const started = Date.now();
  const { chromium } = await import("playwright-core");
  const target = new URL(options.url);
  const origin = target.origin;
  const viewport = options.viewport ?? { width: 960, height: 600 };
  const obs: Omit<Observation, "typecheck"> = {
    loaded: false,
    pageErrors: [],
    consoleErrors: [],
    runtimeErrors: [],
    failedRequests: [],
    blockedRequests: [],
    hasCanvas: false,
    rafFrames: 0,
    frameMs: null,
    screen: null,
    idleDiff: null,
    inputDiff: null,
    inputsTried: [],
    before: null,
    after: null,
    softwareGL: false,
    boot: null,
    hudChars: null,
    audioContexts: null,
  };
  const screenshots: BrowserPlaytestResult["screenshots"] = { started: null, input: null };
  let thumbnail: string | null = null;

  const args = [
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
    "--ignore-gpu-blocklist",
    "--autoplay-policy=no-user-gesture-required",
    "--mute-audio",
    "--disable-background-networking",
    "--disable-features=Translate,OptimizationHints,MediaRouter",
    "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
    // Everything except the preview host goes to a proxy that doesn't exist.
    "--proxy-server=http://127.0.0.1:9",
    // "<-loopback>" must come first (it removes the implicit loopback bypass), then the one allowed host:port.
    `--proxy-bypass-list=<-loopback>;${target.host}`,
  ];
  // Chrome refuses its own sandbox as root (dev boxes); production workers run unprivileged.
  if (typeof process.getuid === "function" && process.getuid() === 0) args.push("--no-sandbox");

  let browser: Browser | null = null;
  const work = (async () => {
    browser = await chromium.launch({ executablePath: options.chromePath, headless: true, args, timeout: 30_000 });
    const context = await browser.newContext({ viewport, deviceScaleFactor: 1, serviceWorkers: "block", acceptDownloads: false });
    await context.route("**/*", (route) => {
      const url = route.request().url();
      let allowed = false;
      try {
        const u = new URL(url);
        allowed = u.origin === origin || u.protocol === "data:" || u.protocol === "blob:";
      } catch {
        allowed = false;
      }
      if (allowed) return route.continue();
      obs.blockedRequests.push(url.slice(0, 200));
      return route.abort("blockedbyclient");
    });
    await context.routeWebSocket(/.*/, (ws) => {
      if (new URL(ws.url()).host === target.host) ws.connectToServer();
      else ws.close({ code: 1008, reason: "No network in GameSmith games" });
    });
    await context.addInitScript(INIT);
    const page = await context.newPage();
    page.on("pageerror", (e) => obs.pageErrors.push(`${e.message}${e.stack ? `\n${e.stack.split("\n").slice(1, 4).join("\n")}` : ""}`));
    page.on("console", (m) => {
      if (m.type() === "error") obs.consoleErrors.push(m.text().slice(0, 1000));
    });
    page.on("requestfailed", (r) => {
      const failure = r.failure()?.errorText ?? "";
      // Aborts come from navigations (Vite reloads after optimizing a new dependency), not missing files; 404s are caught below.
      if (failure.includes("BLOCKED_BY_CLIENT") || failure.includes("ERR_ABORTED")) return;
      obs.failedRequests.push(`${r.url().replace(origin, "")} (${failure})`);
    });
    page.on("response", (r) => {
      if (r.status() >= 400 && r.url().startsWith(origin)) obs.failedRequests.push(`${r.url().replace(origin, "")} (HTTP ${r.status()})`);
    });

    try {
      // First load compiles three.js in Vite: allow time.
      await page.goto(options.url, { waitUntil: "load", timeout: 45_000 });
      obs.loaded = true;
    } catch (error) {
      obs.loadError = (error as Error).message.split("\n")[0];
      return;
    }
    // Vite reloads the page once when it discovers a dependency it hasn't pre-bundled yet.
    let navigations = 0;
    page.on("framenavigated", (frame) => {
      if (frame === page.mainFrame()) navigations++;
    });
    await page.waitForSelector("canvas", { timeout: 12_000 }).catch(() => null);
    await sleep(1500);
    if (navigations > 0) {
      await page.waitForLoadState("load", { timeout: 30_000 }).catch(() => null);
      await page.waitForSelector("canvas", { timeout: 12_000 }).catch(() => null);
      await sleep(1500);
    }
    obs.hasCanvas = (await page.$("canvas")) !== null;
    obs.softwareGL = await page
      .evaluate(() => {
        const gl = document.createElement("canvas").getContext("webgl");
        const ext = gl?.getExtension("WEBGL_debug_renderer_info");
        const name = ext && gl ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : "";
        return /swiftshader|llvmpipe|software/i.test(name);
      })
      .catch(() => false);

    // Frame timing over ~1.5 s.
    const f0 = await page.evaluate(() => (window as unknown as { __gsPlaytest: { frames: number[] } }).__gsPlaytest.frames.length).catch(() => 0);
    await sleep(1500);
    const frames = await page
      .evaluate((from) => (window as unknown as { __gsPlaytest: { frames: number[] } }).__gsPlaytest.frames.slice(from), f0)
      .catch(() => [] as number[]);
    obs.rafFrames = frames.length;
    obs.frameMs = frameStats(frames);

    // Title screen: kit GameFlow state, or any visible text over the canvas before play.
    const visibleText = () =>
      page
        .evaluate(() => {
          let chars = 0;
          for (const el of Array.from(document.body.querySelectorAll<HTMLElement>("body *"))) {
            if (el.tagName === "CANVAS" || el.tagName === "SCRIPT" || el.tagName === "STYLE" || el.children.length > 0) continue;
            const r = el.getBoundingClientRect();
            const cs = getComputedStyle(el);
            if (r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none" && Number(cs.opacity) > 0.05) chars += (el.textContent ?? "").trim().length;
          }
          return chars;
        })
        .catch(() => 0);
    const bootTelemetry = await telemetry(page);
    obs.boot = { state: typeof bootTelemetry?.state === "string" ? bootTelemetry.state : null, overlayChars: await visibleText() };

    // Start the game (title screens start on any key or click).
    const box = (await page.$("canvas").then((c) => c?.boundingBox())) ?? { x: 0, y: 0, width: viewport.width, height: viewport.height };
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    await page.mouse.click(cx, cy).catch(() => null);
    await page.keyboard.press("Enter").catch(() => null);
    await sleep(700);

    const idleA = await shot(page);
    await sleep(600);
    const idleB = await shot(page);
    screenshots.started = idleB;
    obs.before = await telemetry(page);

    // Hold the plan's controls for ~1.2 s, moving the pointer if it aims.
    const keys = options.inputs.filter((k) => k !== "pointer");
    const pointer = options.inputs.includes("pointer");
    obs.inputsTried = options.inputs.slice(0, 6);
    // Taps first (turn-based games move one tile per press), then a hold (real-time games).
    for (let round = 0; round < 2; round++) {
      for (const k of keys) {
        await page.keyboard.press(k, { delay: 60 }).catch(() => null);
        await sleep(140);
      }
    }
    for (const k of keys) await page.keyboard.down(k).catch(() => null);
    if (pointer) {
      await page.mouse.move(cx, cy).catch(() => null);
      await page.mouse.down().catch(() => null);
    }
    for (let i = 0; i < 6; i++) {
      if (pointer) await page.mouse.move(cx + Math.cos(i) * box.width * 0.3, cy + Math.sin(i) * box.height * 0.3, { steps: 4 }).catch(() => null);
      await sleep(200);
    }
    const held = await shot(page);
    screenshots.input = held;
    for (const k of keys) await page.keyboard.up(k).catch(() => null);
    if (pointer) await page.mouse.up().catch(() => null);
    obs.hudChars = await visibleText();
    await sleep(300);
    obs.after = await telemetry(page);
    obs.audioContexts = await page.evaluate(() => (window as unknown as { __gsPlaytest: { audio: number } }).__gsPlaytest.audio).catch(() => 0);

    try {
      const a = idleA ? decodePng(idleA) : null;
      const b = idleB ? decodePng(idleB) : null;
      const c = held ? decodePng(held) : null;
      if (b) obs.screen = imageStats(b);
      if (a && b) obs.idleDiff = imageDiff(a, b);
      if (b && c) obs.inputDiff = imageDiff(b, c);
    } catch (error) {
      console.error("[playtest] screenshot decode failed", (error as Error).message);
    }

    try {
      const cdp = await context.newCDPSession(page);
      const res = (await cdp.send("Page.captureScreenshot", {
        format: "jpeg",
        quality: 60,
        clip: { x: 0, y: 0, width: viewport.width, height: viewport.height, scale: 1 / 3 },
      })) as { data: string };
      thumbnail = `data:image/jpeg;base64,${res.data}`;
    } catch {
      thumbnail = null;
    }

    const runtime = await page
      .evaluate(() => (window as unknown as { __gsPlaytest: { errors: string[] } }).__gsPlaytest.errors)
      .catch(() => [] as string[]);
    obs.runtimeErrors.push(...runtime);
  })();

  work.catch(() => null);
  const timeoutMs = options.timeoutMs ?? 90_000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      work,
      new Promise<void>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Playtest timed out after ${Math.round(timeoutMs / 1000)} s`)), timeoutMs);
      }),
    ]);
  } catch (error) {
    if (!obs.loaded) obs.loadError = (error as Error).message;
    else obs.pageErrors.push((error as Error).message);
  } finally {
    clearTimeout(timer);
    await (browser as Browser | null)?.close().catch(() => null);
  }
  return { observation: obs, screenshots, thumbnail, durationMs: Date.now() - started };
}
