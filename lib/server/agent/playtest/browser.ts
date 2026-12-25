import "server-only";

import type { Browser, Page } from "playwright-core";

import { launchLockedChrome } from "@/lib/server/chrome";

import type { Observation, TelemetrySnapshot } from "./analysis";
import { decodePng, imageDiff, imageStats } from "./png";

export type BrowserPlaytestOptions = {
  url: string;
  chromePath: string;
  inputs: string[];
  timeoutMs?: number;
  viewport?: { width: number; height: number };
};

export type BrowserPlaytestResult = {
  observation: Omit<Observation, "typecheck">;
  screenshots: { started: Buffer | null; input: Buffer | null };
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

const PHASES = ["launch", "load", "canvas", "frames", "input", "finish"] as const;

class PlaytestTimeout extends Error {}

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

  const phases: Record<string, number> = {};
  obs.phases = phases;
  let mark = Date.now();
  let current: string = PHASES[0];
  const phase = (name: (typeof PHASES)[number]) => {
    const now = Date.now();
    phases[name] = now - mark;
    mark = now;
    current = PHASES[PHASES.indexOf(name) + 1] ?? name;
  };
  let browser: Browser | null = null;
  const work = (async () => {
    browser = await launchLockedChrome({
      executablePath: options.chromePath,
      url: options.url,
      extraArgs: ["--autoplay-policy=no-user-gesture-required", "--mute-audio"],
    });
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
    phase("launch");
    page.on("pageerror", (e) => obs.pageErrors.push(`${e.message}${e.stack ? `\n${e.stack.split("\n").slice(1, 4).join("\n")}` : ""}`));
    page.on("console", (m) => {
      if (m.type() === "error") obs.consoleErrors.push(m.text().slice(0, 1000));
    });
    page.on("requestfailed", (r) => {
      const failure = r.failure()?.errorText ?? "";
      if (failure.includes("BLOCKED_BY_CLIENT") || failure.includes("ERR_ABORTED")) return;
      obs.failedRequests.push(`${r.url().replace(origin, "")} (${failure})`);
    });
    page.on("response", (r) => {
      if (r.status() >= 400 && r.url().startsWith(origin)) obs.failedRequests.push(`${r.url().replace(origin, "")} (HTTP ${r.status()})`);
    });

    try {
      await page.goto(options.url, { waitUntil: "load", timeout: 45_000 });
      obs.loaded = true;
      phase("load");
    } catch (error) {
      obs.loadError = (error as Error).message.split("\n")[0];
      return;
    }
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
    phase("canvas");
    obs.softwareGL = await page
      .evaluate(() => {
        const gl = document.createElement("canvas").getContext("webgl");
        const ext = gl?.getExtension("WEBGL_debug_renderer_info");
        const name = ext && gl ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : "";
        return /swiftshader|llvmpipe|software/i.test(name);
      })
      .catch(() => false);

    const f0 = await page.evaluate(() => (window as unknown as { __gsPlaytest: { frames: number[] } }).__gsPlaytest.frames.length).catch(() => 0);
    await sleep(1500);
    const frames = await page
      .evaluate((from) => (window as unknown as { __gsPlaytest: { frames: number[] } }).__gsPlaytest.frames.slice(from), f0)
      .catch(() => [] as number[]);
    obs.rafFrames = frames.length;
    obs.frameMs = frameStats(frames);
    phase("frames");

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

    const keys = options.inputs.filter((k) => k !== "pointer");
    const pointer = options.inputs.includes("pointer");
    obs.inputsTried = options.inputs.slice(0, 6);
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
      if (pointer) await page.mouse.move(cx + Math.cos(i) * box.width * 0.3, cy + Math.sin(i) * box.height * 0.3, { steps: 2 }).catch(() => null);
      await sleep(200);
    }
    const held = await shot(page);
    screenshots.input = held;
    phase("input");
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
    phase("finish");
  })();

  work.catch(() => null);
  const timeoutMs = options.timeoutMs ?? 90_000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      work,
      new Promise<void>((_, reject) => {
        timer = setTimeout(() => reject(new PlaytestTimeout(`Playtest timed out after ${Math.round(timeoutMs / 1000)} s`)), timeoutMs);
      }),
    ]);
  } catch (error) {
    const message = (error as Error).message;
    const ranFrames = error instanceof PlaytestTimeout && phases.frames !== undefined && obs.rafFrames > 0;
    if (error instanceof PlaytestTimeout) obs.timedOutDuring = current;
    if (!obs.loaded) obs.loadError = message;
    else if (!ranFrames) obs.pageErrors.push(error instanceof PlaytestTimeout ? `${message}: the game never got through its first frames (a freeze or a very heavy start)` : message);
  } finally {
    clearTimeout(timer);
    await (browser as Browser | null)?.close().catch(() => null);
  }
  return { observation: obs, screenshots, thumbnail, durationMs: Date.now() - started };
}
