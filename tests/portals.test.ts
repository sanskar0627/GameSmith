import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import vm from "node:vm";

import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const clerk = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("@clerk/nextjs/server", () => ({
  auth: async () => ({ userId: clerk.userId, orgId: null, redirectToSignIn: () => {} }),
  currentUser: async () => null,
}));
vi.mock("next/cache", () => ({ refresh: vi.fn(), revalidatePath: vi.fn() }));

import { GET as packageRoute } from "@/app/api/games/[gameId]/portals/[portal]/route";
import { GET as stateRoute } from "@/app/api/games/[gameId]/portals/route";
import { open } from "@/lib/crypto/keyring";
import { db } from "@/lib/db";
import { appProjects, gameBuilds, games, portalConnections, portalReleases } from "@/lib/db/schema";
import { evaluatePortal, packageBlockers, PORTAL_LIMITS, type BuildFacts, type PortalContext } from "@/lib/portals/rules";
import { PORTALS } from "@/lib/portals/types";
import { buildStorage, LocalDiskStorage, setBuildStorageForTests } from "@/lib/server/games/storage";
import { keyring } from "@/lib/server/keys";
import { bridgeScript, type BridgeConfig } from "@/lib/server/portals/bridge";
import { connectItch, openPortalKey, portalConnectionContext } from "@/lib/server/portals/connections";
import { butlerPush, targetFromUrl, verifyItchKey } from "@/lib/server/portals/itch";
import { portalIndexHtml, portalPackage } from "@/lib/server/portals/package";
import { scanBuild } from "@/lib/server/portals/scan";
import { portalsState, savePortalSettings, uploadToItch } from "@/lib/server/portals/service";
import { writeZip } from "@/lib/server/sandbox/archive";
import { getOrCreateProject } from "@/lib/server/ship/projects";

import { readZip } from "./support/archives";
import { createGame, createUser } from "./support/factories";

const GAME_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <title>Game</title>
    <script type="module" crossorigin src="./assets/index-AbC_12.js"></script>
    <link rel="stylesheet" href="./assets/style.css">
  </head>
  <body></body>
</html>`;

const web = (extra: { path: string; data: string | Buffer }[] = []) =>
  [
    { path: "index.html", data: GAME_HTML },
    { path: "assets/index-AbC_12.js", data: 'import"./x";console.log("https://www.w3.org/2000/svg","https://jcgt.org/paper");window.GameSmithPortal;' },
    { path: "assets/style.css", data: "body{background:url(./bg.png)}" },
    { path: "assets/bg.png", data: Buffer.alloc(64) },
    ...extra,
  ].map((f) => ({ path: f.path, data: Buffer.isBuffer(f.data) ? f.data : Buffer.from(f.data) }));

function ctx(facts: BuildFacts | null, overrides: Partial<PortalContext> = {}): PortalContext {
  return { published: { version: 3 }, facts, mobile: "passed", settings: {}, itchConnected: false, itchUploadAvailable: false, ...overrides };
}

const status = (checks: { id: string; status: string }[], id: string) => checks.find((c) => c.id === id)?.status;

describe("build scan and checklists", () => {
  it("reads a clean vite build", () => {
    const facts = scanBuild(web());
    expect(facts.indexAtRoot).toBe(true);
    expect(facts.absoluteRefs).toEqual([]);
    expect(facts.missingRefs).toEqual([]);
    expect(facts.caseMismatches).toEqual([]);
    expect(facts.externalHosts).toEqual([]);
    expect(facts.usesKitPortal).toBe(true);
    expect(facts.hasViewport).toBe(false);
    expect(facts.entryBytes).toBeLessThan(facts.totalBytes);
    for (const portal of PORTALS) {
      const checks = evaluatePortal(portal, ctx(facts, { settings: { discordClientId: "123456789012345678" } }));
      expect(checks.filter((c) => c.status === "fail"), portal).toEqual([]);
    }
  });

  it("finds absolute paths, letter case mistakes, outside requests, links and other ads", () => {
    const html = GAME_HTML.replace("./assets/index-AbC_12.js", "/assets/index-AbC_12.js").replace("./assets/style.css", "./assets/Style.css");
    const facts = scanBuild([
      ...web().filter((f) => f.path !== "index.html"),
      { path: "index.html", data: Buffer.from(html) },
      { path: "assets/more.js", data: Buffer.from('fetch("https://fonts.googleapis.com/css");window.open("https://my-site.com/more");var s="//pagead2.googlesyndication.com"') },
    ]);
    expect(facts.absoluteRefs).toEqual(["/assets/index-AbC_12.js"]);
    expect(facts.caseMismatches).toEqual(["assets/Style.css"]);
    expect(facts.externalHosts).toEqual(["fonts.googleapis.com", "my-site.com"]);
    expect(facts.externalLinks).toEqual(["my-site.com"]);
    expect(facts.adNetworks).toEqual(["Google AdSense"]);
    const poki = evaluatePortal("poki", ctx(facts));
    expect(status(poki, "relative")).toBe("fail");
    expect(status(poki, "refs")).toBe("fail");
    expect(status(poki, "network")).toBe("fail");
    expect(status(poki, "links")).toBe("fail");
    expect(status(poki, "ads")).toBe("fail");
    const discord = evaluatePortal("discord", ctx(facts));
    expect(status(discord, "relative")).toBe("warn");
    expect(status(discord, "client-id")).toBe("fail");
    expect(status(evaluatePortal("crazygames", ctx(facts)), "network")).toBe("warn");
  });

  it("applies each portal's size and file rules", () => {
    const many = Array.from({ length: 1001 }, (_, i) => ({ path: `a/f${i}.bin`, data: Buffer.alloc(1) }));
    const facts = scanBuild(web(many));
    expect(status(evaluatePortal("itch", ctx(facts)), "files")).toBe("fail");
    expect(status(evaluatePortal("crazygames", ctx(facts)), "files")).toBe("pass");
    expect(packageBlockers(evaluatePortal("itch", ctx(facts))).map((c) => c.id)).toEqual(["files"]);

    const bigFacts: BuildFacts = { ...scanBuild(web()), totalBytes: 60_000_000 };
    const crazy = evaluatePortal("crazygames", ctx(bigFacts));
    expect(status(crazy, "initial")).toBe("warn");
    expect(status(crazy, "initial-mobile")).toBe("warn");
    expect(status(evaluatePortal("crazygames", ctx({ ...bigFacts, entryBytes: 51_000_000 })), "initial")).toBe("fail");
    expect(status(evaluatePortal("poki", ctx({ ...bigFacts, entryBytes: 9_000_000 })), "initial")).toBe("warn");
    expect(status(evaluatePortal("youtube", ctx({ ...bigFacts, entryBytes: 31 * 1_048_576 })), "initial")).toBe("fail");
    expect(PORTAL_LIMITS.youtube.maxFile).toBe(30 * 1_048_576);

    const named = scanBuild(web([{ path: "assets/my sound (1).mp3", data: Buffer.alloc(4) }]));
    expect(status(evaluatePortal("youtube", ctx(named)), "names")).toBe("fail");
    expect(status(evaluatePortal("itch", ctx(named)), "names")).toBeUndefined();
  });

  it("asks for a published build, and treats the mobile playtest per portal", () => {
    expect(evaluatePortal("itch", ctx(null, { published: null }))).toEqual([expect.objectContaining({ id: "published", status: "fail" })]);
    const facts = scanBuild(web());
    expect(status(evaluatePortal("poki", ctx(facts, { mobile: "failed" })), "mobile")).toBe("fail");
    expect(status(evaluatePortal("itch", ctx(facts, { mobile: "failed" })), "mobile")).toBe("warn");
    expect(status(evaluatePortal("poki", ctx(facts, { mobile: "untested" })), "mobile")).toBe("warn");
    expect(status(evaluatePortal("itch", ctx(facts, { itchUploadAvailable: true })), "upload")).toBe("warn");
    expect(status(evaluatePortal("itch", ctx(facts, { itchUploadAvailable: true, itchConnected: true, settings: { itchTarget: "me/game" } })), "upload")).toBe("pass");
  });
});

describe("packaging", () => {
  it("leaves the itch.io zip as the build with index.html at the root", async () => {
    const pkg = await portalPackage({ portal: "itch", web: web(), title: "Ember Orbit", brandColor: "#ff5500", settings: {} });
    const zip = readZip(writeZip(pkg.entries));
    expect(zip.map((e) => e.name).sort()).toEqual(["assets/bg.png", "assets/index-AbC_12.js", "assets/style.css", "index.html"]);
    expect(zip.find((e) => e.name === "index.html")!.data.toString()).toBe(GAME_HTML);
    expect(pkg.filename).toBe("ember-orbit-itch.zip");
  });

  it("loads each portal SDK and the bridge before the game's own scripts", async () => {
    for (const portal of ["poki", "crazygames", "youtube", "telegram"] as const) {
      const pkg = await portalPackage({ portal, web: web(), title: "Ember Orbit", brandColor: "#ff5500", settings: {} });
      const zip = readZip(writeZip(pkg.entries));
      const names = zip.map((e) => e.name);
      expect(names[0]).toBe("index.html");
      expect(names).toContain("gamesmith-portal.js");
      const html = zip.find((e) => e.name === "index.html")!.data.toString();
      const sdk = html.indexOf("<script src=\"https://");
      const bridge = html.indexOf('<script src="gamesmith-portal.js">');
      const game = html.indexOf("./assets/index-AbC_12.js");
      expect(sdk, portal).toBeGreaterThan(0);
      expect(sdk).toBeLessThan(bridge);
      expect(bridge).toBeLessThan(game);
      expect(html).toContain('name="viewport"');
      expect(html).toContain("user-select:none");
      expect(names.some((n) => n === "SETUP.txt")).toBe(portal === "telegram");
    }
    expect(portalIndexHtml("<html><body>x</body></html>", "poki")).toMatch(/<html>\n {2}<head>\n {4}<meta name="viewport"/);
    expect(portalIndexHtml('<head><meta charset="utf-8"><title>t</title>', "telegram")).toMatch(/^<head><meta charset="utf-8">\n {4}<meta name="viewport"[^]*telegram-web-app\.js[^]*<title>/);
    const early = portalIndexHtml('<head><script src="a.js"></script><meta charset="utf-8">', "poki");
    expect(early.indexOf("poki-sdk.js")).toBeLessThan(early.indexOf("a.js"));
  });

  it("bundles the Discord SDK locally with its licenses and the app id", async () => {
    const pkg = await portalPackage({ portal: "discord", web: web(), title: "Ember Orbit", brandColor: "#ff5500", settings: { discordClientId: "123456789012345678" } });
    const zip = readZip(writeZip(pkg.entries));
    const names = zip.map((e) => e.name);
    expect(names).toEqual(expect.arrayContaining(["discord-sdk.js", "THIRD_PARTY_LICENSES.txt", "SETUP.txt", "gamesmith-portal.js"]));
    const html = zip.find((e) => e.name === "index.html")!.data.toString();
    expect(html).toContain('<script src="discord-sdk.js"></script>');
    expect(html).not.toMatch(/src="https?:/);
    expect(zip.find((e) => e.name === "gamesmith-portal.js")!.data.toString()).toContain('"discordClientId":"123456789012345678"');
    expect(zip.find((e) => e.name === "THIRD_PARTY_LICENSES.txt")!.data.toString()).toContain("Discord Inc.");
    expect(zip.find((e) => e.name === "SETUP.txt")!.data.toString()).toContain("URL Mappings");
  });
});

type Listener = (event?: unknown) => void;

class FakeAudioContext {
  state = "running";
  suspend() {
    this.state = "suspended";
    return Promise.resolve();
  }
  resume() {
    this.state = "running";
    return Promise.resolve();
  }
}

function browser(config: BridgeConfig, globals: Record<string, unknown> = {}, search = "") {
  const listeners: Record<string, Listener[]> = {};
  const docListeners: Record<string, Listener[]> = {};
  const window: Record<string, unknown> = {
    addEventListener: (type: string, fn: Listener) => (listeners[type] ??= []).push(fn),
    requestAnimationFrame: (fn: () => void) => {
      fn();
      return 1;
    },
    AudioContext: FakeAudioContext,
    location: { search },
    ...globals,
  };
  const document = {
    hidden: false,
    addEventListener: (type: string, fn: Listener) => (docListeners[type] ??= []).push(fn),
    querySelectorAll: () => [],
    documentElement: { style: { setProperty: vi.fn() } },
  };
  window.document = document;
  vm.runInContext(bridgeScript(config), vm.createContext({ window, document, console, setTimeout, URLSearchParams }));
  const api = window.GameSmithPortal as Record<string, (...args: unknown[]) => unknown> & { _state: Record<string, boolean> };
  const fire = (type: string, event: unknown = { key: "a", preventDefault: () => {} }) => listeners[type]?.forEach((fn) => fn(event));
  const fireDoc = (type: string) => docListeners[type]?.forEach((fn) => fn());
  const audio = () => new (window.AudioContext as typeof FakeAudioContext)();
  return { window, document, api, fire, fireDoc, audio };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

function pokiSdk(rewarded = true) {
  return {
    init: vi.fn(async () => {}),
    gameLoadingFinished: vi.fn(),
    gameplayStart: vi.fn(),
    gameplayStop: vi.fn(),
    commercialBreak: vi.fn(async (onStart?: () => void) => onStart?.()),
    rewardedBreak: vi.fn(async (opts?: { onStart?: () => void }) => {
      opts?.onStart?.();
      return rewarded;
    }),
  };
}

describe("portal bridges (mocked SDK globals)", () => {
  it("Poki: loading finished on load, gameplay from the first input, muted ad breaks, no duplicate events", async () => {
    const PokiSDK = pokiSdk();
    let endBreak = () => {};
    PokiSDK.commercialBreak.mockImplementationOnce((onStart?: () => void) => {
      onStart?.();
      return new Promise<void>((resolve) => (endBreak = resolve));
    });
    const b = browser({ portal: "poki", brandColor: "#000000" }, { PokiSDK });
    const ctxAudio = b.audio();
    b.fire("load");
    await flush();
    expect(PokiSDK.init).toHaveBeenCalledTimes(1);
    expect(PokiSDK.gameLoadingFinished).toHaveBeenCalledTimes(1);
    b.fire("pointerdown");
    b.fire("keydown");
    await flush();
    expect(PokiSDK.gameplayStart).toHaveBeenCalledTimes(1);
    const brk = b.api.commercialBreak() as Promise<void>;
    await flush();
    expect(PokiSDK.gameplayStop).toHaveBeenCalledTimes(1);
    expect(ctxAudio.state).toBe("suspended");
    b.api.gameplayStart();
    endBreak();
    await brk;
    await flush();
    expect(PokiSDK.commercialBreak).toHaveBeenCalledTimes(1);
    expect(PokiSDK.gameplayStart).toHaveBeenCalledTimes(1);
    expect(ctxAudio.state).toBe("running");
    expect(await b.api.rewardedBreak()).toBe(true);
    const keyEvent = { key: "ArrowDown", code: "ArrowDown", preventDefault: vi.fn() };
    b.fire("keydown", keyEvent);
    expect(keyEvent.preventDefault).toHaveBeenCalled();
  });

  it("Poki: the kit takes over once it claims the bridge", async () => {
    const PokiSDK = pokiSdk(false);
    const b = browser({ portal: "poki", brandColor: "#000000" }, { PokiSDK });
    b.api.claim();
    b.fire("load");
    b.fire("pointerdown");
    await flush();
    expect(PokiSDK.gameLoadingFinished).not.toHaveBeenCalled();
    expect(PokiSDK.gameplayStart).not.toHaveBeenCalled();
    b.api.gameplayStart();
    await flush();
    expect(PokiSDK.gameLoadingFinished).toHaveBeenCalledTimes(1);
    expect(PokiSDK.gameplayStart).toHaveBeenCalledTimes(1);
    expect(await b.api.rewardedBreak()).toBe(false);
    expect(b.api._state.playing).toBe(true);
  });

  it("Poki blocked by an ad blocker: the game still runs and rewards are refused", async () => {
    const b = browser({ portal: "poki", brandColor: "#000000" });
    await b.api.commercialBreak();
    expect(await b.api.rewardedBreak()).toBe(false);
    b.fire("load");
    expect(b.api._state.loaded).toBe(true);
  });

  it("CrazyGames: loading start/stop, midgame and rewarded ads through requestAd", async () => {
    const calls: string[] = [];
    let nextAd: "finish" | "error" = "finish";
    const sdk = {
      environment: "crazygames",
      init: vi.fn(async () => {}),
      game: {
        loadingStart: () => calls.push("loadingStart"),
        loadingStop: () => calls.push("loadingStop"),
        gameplayStart: () => calls.push("gameplayStart"),
        gameplayStop: () => calls.push("gameplayStop"),
        happytime: () => calls.push("happytime"),
      },
      ad: {
        requestAd: vi.fn((type: string, cb: { adStarted: () => void; adFinished: () => void; adError: (e: unknown) => void }) => {
          calls.push(`ad:${type}`);
          cb.adStarted();
          if (nextAd === "finish") cb.adFinished();
          else cb.adError({ code: "unfilled" });
        }),
      },
    };
    const b = browser({ portal: "crazygames", brandColor: "#000000" }, { CrazyGames: { SDK: sdk } });
    b.fire("load");
    b.fire("pointerdown");
    await flush();
    await b.api.commercialBreak();
    expect(await b.api.rewardedBreak()).toBe(true);
    nextAd = "error";
    expect(await b.api.rewardedBreak()).toBe(false);
    b.api.happyTime();
    await flush();
    expect(calls).toEqual(["loadingStart", "loadingStop", "gameplayStart", "gameplayStop", "ad:midgame", "ad:rewarded", "ad:rewarded", "happytime"]);
  });

  it("YouTube Playables: first frame, game ready, pause and mute from YouTube, no page visibility", async () => {
    const handlers: Record<string, (v?: unknown) => void> = {};
    const ytgame = {
      game: { firstFrameReady: vi.fn(), gameReady: vi.fn() },
      system: {
        isAudioEnabled: () => true,
        onPause: (fn: () => void) => (handlers.pause = fn),
        onResume: (fn: () => void) => (handlers.resume = fn),
        onAudioEnabledChange: (fn: (v: unknown) => void) => (handlers.audio = fn),
      },
    };
    const b = browser({ portal: "youtube", brandColor: "#000000" }, { ytgame });
    expect(ytgame.game.firstFrameReady).toHaveBeenCalledTimes(1);
    const sound = b.audio();
    const paused = vi.fn();
    b.api.on("pause", paused);
    b.fire("load");
    expect(ytgame.game.gameReady).toHaveBeenCalledTimes(1);
    handlers.pause!();
    expect(paused).toHaveBeenCalled();
    expect(sound.state).toBe("suspended");
    handlers.resume!();
    await flush();
    expect(sound.state).toBe("running");
    handlers.audio!(false);
    expect(sound.state).toBe("suspended");
    expect(b.api.audioEnabled()).toBe(false);
    b.fireDoc("visibilitychange");
    expect(sound.state).toBe("suspended");
  });

  it("Telegram: ready, expand, full screen on phones, back button and haptics", async () => {
    const events: Record<string, () => void> = {};
    const tg = {
      platform: "android",
      themeParams: { bg_color: "#101010", text_color: "#ffffff" },
      isVersionAtLeast: (v: string) => Number(v) <= 8,
      ready: vi.fn(),
      expand: vi.fn(),
      disableVerticalSwipes: vi.fn(),
      requestFullscreen: vi.fn(),
      setHeaderColor: vi.fn(),
      setBackgroundColor: vi.fn(),
      onEvent: (name: string, fn: () => void) => (events[name] = fn),
      BackButton: { show: vi.fn(), hide: vi.fn(), onClick: (fn: () => void) => (events.back = fn) },
      HapticFeedback: { impactOccurred: vi.fn(), notificationOccurred: vi.fn(), selectionChanged: vi.fn() },
    };
    const b = browser({ portal: "telegram", brandColor: "#ff5500" }, { Telegram: { WebApp: tg } });
    expect(tg.ready).toHaveBeenCalled();
    expect(tg.expand).toHaveBeenCalled();
    expect(tg.disableVerticalSwipes).toHaveBeenCalled();
    expect(tg.requestFullscreen).toHaveBeenCalled();
    expect(tg.setHeaderColor).toHaveBeenCalledWith("#ff5500");
    expect(b.document.documentElement.style.setProperty).toHaveBeenCalledWith("--gs-tg-bg-color", "#101010");
    const back = vi.fn();
    b.api.on("back", back);
    b.api.backButton(true);
    expect(tg.BackButton.show).toHaveBeenCalled();
    events.back!();
    expect(back).toHaveBeenCalled();
    b.api.haptic("success");
    b.api.haptic("heavy");
    b.api.haptic("select");
    expect(tg.HapticFeedback.notificationOccurred).toHaveBeenCalledWith("success");
    expect(tg.HapticFeedback.impactOccurred).toHaveBeenCalledWith("heavy");
    expect(tg.HapticFeedback.selectionChanged).toHaveBeenCalled();
    const paused = vi.fn();
    b.api.on("pause", paused);
    events.deactivated!();
    expect(paused).toHaveBeenCalled();
  });

  it("Discord: handshake only inside Discord, with the configured app id", async () => {
    const created: string[] = [];
    class DiscordSDK {
      constructor(readonly clientId: string) {
        created.push(clientId);
      }
      ready = vi.fn(async () => {});
    }
    const outside = browser({ portal: "discord", brandColor: "#000000", discordClientId: "123456789012345678" }, { GameSmithDiscord: { DiscordSDK } });
    expect(created).toEqual([]);
    expect(outside.api.discord).toBeUndefined();
    const inside = browser({ portal: "discord", brandColor: "#000000", discordClientId: "123456789012345678" }, { GameSmithDiscord: { DiscordSDK } }, "?frame_id=f1&instance_id=i1");
    expect(created).toEqual(["123456789012345678"]);
    expect(await (inside.api as unknown as { discordReady: Promise<boolean> }).discordReady).toBe(true);
  });
});

describe("kit portal module", () => {
  afterEach(() => {
    delete (globalThis as { window?: unknown }).window;
    vi.resetModules();
  });

  it("is a stub in previews: no SDK, rewards granted, breaks resolve at once", async () => {
    vi.resetModules();
    const { portal } = await import("@/sandbox/template/files/src/kit/portal");
    expect(portal.name).toBe("none");
    expect(portal.active).toBe(false);
    portal.ready();
    portal.gameplayStart();
    await portal.commercialBreak();
    expect(await portal.rewardedBreak()).toBe(true);
    expect(portal.onBack(() => {})).toBeTypeOf("function");
  });

  it("drives the packaged bridge", async () => {
    vi.resetModules();
    const PokiSDK = pokiSdk(false);
    const b = browser({ portal: "poki", brandColor: "#000000" }, { PokiSDK });
    (globalThis as { window?: unknown }).window = b.window;
    const { portal } = await import("@/sandbox/template/files/src/kit/portal");
    expect(portal.name).toBe("poki");
    expect(b.api._state.claimed).toBe(false);
    portal.ready();
    expect(b.api._state.claimed).toBe(true);
    portal.gameplayStart();
    await portal.commercialBreak();
    expect(await portal.rewardedBreak()).toBe(false);
    await flush();
    expect(PokiSDK.gameLoadingFinished).toHaveBeenCalledTimes(1);
    expect(PokiSDK.commercialBreak).toHaveBeenCalledTimes(1);
    expect(PokiSDK.rewardedBreak).toHaveBeenCalledTimes(1);
  });
});

function itchFetch(responses: { profile?: [number, unknown]; games?: [number, unknown] } = {}) {
  const seen: { url: string; auth: string | null }[] = [];
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    seen.push({ url, auth: new Headers(init?.headers).get("authorization") });
    const [code, body] = url.endsWith("/profile/games")
      ? (responses.games ?? [200, { games: [{ id: 7, title: "Ember Orbit", url: "https://someone.itch.io/ember-orbit" }, { id: 8, title: "Custom", url: "https://games.example.com/x" }] }])
      : (responses.profile ?? [200, { user: { username: "someone", id: 1 } }]);
    return new Response(JSON.stringify(body), { status: code, headers: { "content-type": "application/json" } });
  });
  return { fetchImpl: fetchImpl as unknown as typeof fetch, seen };
}

const ITCH_KEY = "itchkeyABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

describe("itch.io credentials", () => {
  beforeEach(async () => {
    await createUser("user_a");
    await createUser("user_b");
  });

  it("checks the key with the documented API, seals it bound to the user, and never stores a rejected key", async () => {
    const { fetchImpl, seen } = itchFetch();
    const { connection, profile } = await connectItch("user_a", ` ${ITCH_KEY} `, { fetch: fetchImpl });
    expect(seen.map((s) => s.url)).toEqual(["https://api.itch.io/profile", "https://api.itch.io/profile/games"]);
    expect(seen.every((s) => s.auth === `Bearer ${ITCH_KEY}`)).toBe(true);
    expect(connection).toEqual({ kind: "itch", label: "someone", status: "valid", verifiedAt: expect.any(String) });
    expect(profile.games.map((g) => g.target)).toEqual(["someone/ember-orbit", null]);
    const [row] = await db().select().from(portalConnections).where(eq(portalConnections.userId, "user_a"));
    expect(JSON.stringify(row)).not.toContain(ITCH_KEY);
    expect(open(keyring(), row!, portalConnectionContext("user_a", "itch"))).toBe(ITCH_KEY);
    expect(() => open(keyring(), row!, portalConnectionContext("user_b", "itch"))).toThrow();
    expect(await openPortalKey("user_a", "itch")).toBe(ITCH_KEY);
    expect(await openPortalKey("user_b", "itch")).toBeNull();

    const bad = itchFetch({ profile: [401, { errors: ["invalid key"] }] });
    await expect(connectItch("user_b", ITCH_KEY, { fetch: bad.fetchImpl })).rejects.toThrow("didn't accept");
    const down = itchFetch({ profile: [502, null] });
    await expect(connectItch("user_b", ITCH_KEY, { fetch: down.fetchImpl })).rejects.toMatchObject({ status: 503 });
    await expect(connectItch("user_b", "short", { fetch: fetchImpl })).rejects.toMatchObject({ status: 422 });
    expect(await db().select().from(portalConnections).where(eq(portalConnections.userId, "user_b"))).toEqual([]);
  });

  it("reads game targets from itch.io urls", async () => {
    expect(targetFromUrl("https://Someone.itch.io/Ember-Orbit")).toBe("someone/ember-orbit");
    expect(targetFromUrl("https://evil.com/someone.itch.io/x")).toBeNull();
    const thrown = vi.fn(async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    expect(await verifyItchKey(ITCH_KEY, thrown)).toMatchObject({ ok: false, code: "unreachable" });
  });
});

async function publishedFixture(owner = "user_a") {
  await createUser("user_a");
  await createUser("user_b");
  const game = await createGame(owner, { visibility: "public", currentVersion: 2 });
  const files = web();
  const [build] = await db()
    .insert(gameBuilds)
    .values({ gameId: game.id, version: 2, contentKey: "k".repeat(24), files: files.map((f) => ({ path: f.path, size: f.data.length })), bytes: files.reduce((n, f) => n + f.data.length, 0) })
    .returning();
  for (const f of files) await buildStorage().put(`${game.id}/${build!.id}/${f.path}`, f.data);
  await db().update(games).set({ publishedBuildId: build!.id, publishedAt: new Date() }).where(eq(games.id, game.id));
  return { game, build: build! };
}

function fakeButler(exitCode: number) {
  const dir = mkdtempSync(path.join(tmpdir(), "fake-butler-"));
  const seen = path.join(dir, "seen.txt");
  const script = path.join(dir, "butler");
  writeFileSync(
    script,
    `#!/bin/sh\nprintf '%s\\n' "$@" > "${seen}"\nprintf 'key=%s\\n' "$BUTLER_API_KEY" >> "${seen}"\nunzip -l "$2" >> "${seen}" 2>/dev/null\necho "pushing with key $BUTLER_API_KEY"\nexit ${exitCode}\n`,
  );
  chmodSync(script, 0o755);
  return { script, seen: () => readFileSync(seen, "utf8") };
}

describe("portal state, packages and uploads", () => {
  beforeEach(() => {
    setBuildStorageForTests(new LocalDiskStorage(mkdtempSync(path.join(tmpdir(), "portals-"))));
  });
  afterEach(() => {
    setBuildStorageForTests(null);
    clerk.userId = null;
  });

  it("builds every card from the published build and never returns the key", async () => {
    const { game } = await publishedFixture();
    const { fetchImpl } = itchFetch();
    await connectItch("user_a", ITCH_KEY, { fetch: fetchImpl });
    await getOrCreateProject("user_a", game.id);
    await db()
      .update(appProjects)
      .set({ mobilePlaytest: { ok: true, at: new Date().toISOString(), gameVersion: 2, viewport: { width: 360, height: 640 }, checks: [] } })
      .where(eq(appProjects.gameId, game.id));
    const state = await portalsState("user_a", game.id);
    expect(JSON.stringify(state)).not.toContain(ITCH_KEY);
    expect(state.published).toEqual({ version: 2, bytes: expect.any(Number), files: 4 });
    expect(state.cards.map((c) => c.id)).toEqual([...PORTALS]);
    expect(state.connections).toEqual([expect.objectContaining({ kind: "itch", label: "someone" })]);
    const discord = state.cards.find((c) => c.id === "discord")!;
    expect(discord.status).toBe("blocked");
    expect(discord.packageBytes).toBeGreaterThan(150_000);
    expect(state.cards.find((c) => c.id === "poki")!.status).toBe("ready");
    expect(state.cards.find((c) => c.id === "poki")!.checks.find((c) => c.id === "mobile")!.status).toBe("pass");
    await savePortalSettings("user_a", game.id, { discordClientId: "123456789012345678", telegramBot: "EmberBot" });
    const after = await portalsState("user_a", game.id);
    expect(after.cards.find((c) => c.id === "discord")!.status).toBe("ready");
    expect(after.cards.find((c) => c.id === "telegram")!.setupSteps.join(" ")).toContain("@EmberBot");
    await savePortalSettings("user_a", game.id, { telegramBot: "" });
    expect((await portalsState("user_a", game.id)).settings).toEqual({ discordClientId: "123456789012345678" });
    await expect(portalsState("user_b", game.id)).rejects.toThrow();
  });

  it("serves state and packages to the owner only; everyone else gets 404", async () => {
    const { game } = await publishedFixture();
    const params = (portal?: string) => ({ params: Promise.resolve({ gameId: game.id, portal: portal ?? "poki" }) });
    const req = () => new Request(`http://localhost/api/games/${game.id}/portals`);

    clerk.userId = "user_a";
    expect((await stateRoute(req(), params())).status).toBe(200);
    const res = await packageRoute(req(), params("poki"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toContain("floating-islands-poki.zip");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const zip = readZip(Buffer.from(await res.arrayBuffer()));
    expect(zip[0]!.name).toBe("index.html");
    expect((await packageRoute(req(), params("discord"))).status).toBe(422);
    expect((await packageRoute(req(), params("steam"))).status).toBe(404);
    expect((await packageRoute(req(), { params: Promise.resolve({ gameId: "not-a-uuid", portal: "poki" }) })).status).toBe(404);

    for (const viewer of ["user_b", null]) {
      clerk.userId = viewer;
      expect((await stateRoute(req(), params())).status, String(viewer)).toBe(404);
      for (const portal of PORTALS) expect((await packageRoute(req(), params(portal))).status, `${viewer} ${portal}`).toBe(404);
    }
  });

  it("refuses to package before the game is published", async () => {
    await createUser("user_a");
    const game = await createGame("user_a");
    clerk.userId = "user_a";
    const res = await packageRoute(new Request("http://localhost/"), { params: Promise.resolve({ gameId: game.id, portal: "itch" }) });
    expect(res.status).toBe(422);
    const state = await portalsState("user_a", game.id);
    expect(state.cards.every((c) => c.status === "blocked")).toBe(true);
  });

  it("uploads to itch.io through butler with the key only in its environment", async () => {
    const { game, build } = await publishedFixture();
    const { fetchImpl } = itchFetch();
    await expect(uploadToItch("user_a", game.id, { butler: "/nope", wait: true })).rejects.toThrow("Choose which itch.io game");
    await savePortalSettings("user_a", game.id, { itchTarget: "someone/ember-orbit" });
    await expect(uploadToItch("user_a", game.id, { butler: "/nope", wait: true })).rejects.toThrow("Connect your itch.io API key");
    await expect(uploadToItch("user_a", game.id, { butler: null })).rejects.toMatchObject({ status: 503 });
    await connectItch("user_a", ITCH_KEY, { fetch: fetchImpl });

    const ok = fakeButler(0);
    const release = await uploadToItch("user_a", game.id, { butler: ok.script, wait: true });
    expect(release).toMatchObject({ portal: "itch", status: "uploaded", target: "someone/ember-orbit:html5", version: 2 });
    const seen = ok.seen();
    const lines = seen.split("\n");
    expect(lines.slice(0, 1)[0]).toBe("push");
    expect(lines[2]).toBe("someone/ember-orbit:html5");
    expect(lines.slice(3, 6)).toEqual(["--userversion", "v2", "--if-changed"]);
    expect(lines.slice(0, 6).join(" ")).not.toContain(ITCH_KEY);
    expect(seen).toContain(`key=${ITCH_KEY}`);
    const [row] = await db().select().from(portalReleases).where(eq(portalReleases.id, release.id));
    expect(row!.log).toContain("pushing with key [key]");
    expect(row!.log).not.toContain(ITCH_KEY);
    expect(row!.buildId).toBe(build.id);
    const state = await portalsState("user_a", game.id);
    expect(state.cards.find((c) => c.id === "itch")!.status).toBe("uploaded");
    expect(JSON.stringify(state)).not.toContain(ITCH_KEY);

    const bad = fakeButler(1);
    const failed = await uploadToItch("user_a", game.id, { butler: bad.script, wait: true });
    expect(failed.status).toBe("failed");
    expect(failed.error).toBe("pushing with key [key]");

    await db().insert(portalReleases).values({ gameId: game.id, ownerId: "user_a", portal: "itch", target: "x/y:html5", version: 2 });
    await expect(uploadToItch("user_a", game.id, { butler: ok.script, wait: true })).rejects.toMatchObject({ status: 409 });
    await expect(uploadToItch("user_b", game.id, { butler: ok.script, wait: true })).rejects.toThrow();
  });

  it("kills a butler that hangs", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "hang-"));
    const script = path.join(dir, "butler");
    writeFileSync(script, "#!/bin/sh\nsleep 30\n");
    chmodSync(script, 0o755);
    const result = await butlerPush({ butler: script, zipPath: "/tmp/x.zip", target: "a/b", channel: "html5", userVersion: "v1", apiKey: ITCH_KEY, home: dir, timeoutMs: 200 });
    expect(result.ok).toBe(false);
    expect(result.log).toContain("Timed out.");
    expect(await butlerPush({ butler: script, zipPath: "/tmp/x.zip", target: "A B", channel: "html5", userVersion: "v1", apiKey: ITCH_KEY, home: dir })).toEqual({ ok: false, log: "Invalid itch.io game." });
  });
});
