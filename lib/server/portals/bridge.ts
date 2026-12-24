import "server-only";

import type { PortalId } from "@/lib/portals/types";

export type BridgeConfig = {
  portal: Exclude<PortalId, "itch">;
  brandColor: string;
  discordClientId?: string;
};

export const BRIDGE_FILE = "gamesmith-portal.js";

const CORE = String.raw`(function () {
  "use strict";
  if (window.GameSmithPortal) return;
  var config = __CONFIG__;
  var listeners = { pause: [], resume: [], back: [] };
  var state = { claimed: false, loaded: false, playing: false, inBreak: false, hidden: false };
  var noop = function () {};
  function emit(name) {
    var list = (listeners[name] || []).slice();
    for (var i = 0; i < list.length; i++) {
      try { list[i](); } catch (error) { console.error(error); }
    }
  }
  function safe(fn) {
    return function () {
      try { return fn.apply(null, arguments); } catch (error) { console.warn("[portal]", error); }
    };
  }
  var contexts = [];
  var suspendedByUs = [];
  var NativeAudioContext = window.AudioContext || window.webkitAudioContext;
  if (NativeAudioContext) {
    var Tracked = function () {
      var ctx = new (Function.prototype.bind.apply(NativeAudioContext, [null].concat(Array.prototype.slice.call(arguments))))();
      contexts.push(ctx);
      if (state.inBreak || state.hidden) { ctx.suspend().catch(noop); suspendedByUs.push(ctx); }
      return ctx;
    };
    Tracked.prototype = NativeAudioContext.prototype;
    window.AudioContext = Tracked;
    if (window.webkitAudioContext) window.webkitAudioContext = Tracked;
  }
  function silence() {
    for (var i = 0; i < contexts.length; i++) {
      var ctx = contexts[i];
      if (ctx.state === "running" && suspendedByUs.indexOf(ctx) < 0) { suspendedByUs.push(ctx); ctx.suspend().catch(noop); }
    }
    var media = document.querySelectorAll ? document.querySelectorAll("audio,video") : [];
    for (var j = 0; j < media.length; j++) { if (!media[j].muted) { media[j].muted = true; media[j].dataset.gsMuted = "1"; } }
  }
  function unsilence() {
    if (state.inBreak || state.hidden) return;
    var list = suspendedByUs.splice(0);
    for (var i = 0; i < list.length; i++) list[i].resume().catch(noop);
    var media = document.querySelectorAll ? document.querySelectorAll("audio,video") : [];
    for (var j = 0; j < media.length; j++) { if (media[j].dataset.gsMuted) { media[j].muted = false; delete media[j].dataset.gsMuted; } }
  }
  var adapter = __ADAPTER__;
  var api = {
    name: config.portal,
    version: 1,
    config: config,
    claim: function () { state.claimed = true; },
    loading: function (progress) { if (!state.loaded && adapter.loading) safe(adapter.loading)(Math.max(0, Math.min(1, Number(progress) || 0))); },
    loadingFinished: function () {
      if (state.loaded) return;
      state.loaded = true;
      if (adapter.loadingFinished) safe(adapter.loadingFinished)();
    },
    gameplayStart: function () {
      if (!state.loaded) api.loadingFinished();
      if (state.playing || state.inBreak || state.hidden) return;
      state.playing = true;
      if (adapter.gameplayStart) safe(adapter.gameplayStart)();
    },
    gameplayStop: function () {
      if (!state.playing || state.inBreak) return;
      state.playing = false;
      if (adapter.gameplayStop) safe(adapter.gameplayStop)();
    },
    isPlaying: function () { return state.playing; },
    commercialBreak: function () {
      if (state.inBreak || !adapter.commercialBreak) return Promise.resolve();
      api.gameplayStop();
      state.inBreak = true;
      return new Promise(function (resolve) {
        var done = function () { state.inBreak = false; unsilence(); resolve(); };
        try { Promise.resolve(adapter.commercialBreak(silence)).then(done, done); } catch (error) { done(); }
      });
    },
    rewardedBreak: function () {
      if (state.inBreak || !adapter.rewardedBreak) return Promise.resolve(false);
      var wasPlaying = state.playing;
      api.gameplayStop();
      state.inBreak = true;
      return new Promise(function (resolve) {
        var done = function (ok) { state.inBreak = false; unsilence(); if (wasPlaying) api.gameplayStart(); resolve(ok === true); };
        try { Promise.resolve(adapter.rewardedBreak(silence)).then(done, function () { done(false); }); } catch (error) { done(false); }
      });
    },
    happyTime: function () { if (adapter.happyTime) safe(adapter.happyTime)(); },
    haptic: function (kind) { if (adapter.haptic) safe(adapter.haptic)(String(kind)); },
    backButton: function (visible) { if (adapter.backButton) safe(adapter.backButton)(Boolean(visible)); },
    audioEnabled: function () { return adapter.audioEnabled ? adapter.audioEnabled() !== false : true; },
    on: function (name, fn) {
      if (!listeners[name] || typeof fn !== "function") return noop;
      listeners[name].push(fn);
      return function () { var i = listeners[name].indexOf(fn); if (i >= 0) listeners[name].splice(i, 1); };
    },
    _state: state,
    _pause: function () { state.hidden = true; api.gameplayStop(); silence(); emit("pause"); },
    _resume: function () { state.hidden = false; unsilence(); emit("resume"); },
    _back: function () { emit("back"); },
    _silence: silence,
    _unsilence: unsilence
  };
  window.GameSmithPortal = api;
  if (adapter.start) safe(adapter.start)(api);
  window.addEventListener("load", function () {
    var raf = window.requestAnimationFrame || function (fn) { return setTimeout(fn, 16); };
    raf(function () { raf(function () { if (!state.claimed) api.loadingFinished(); }); });
  });
  var firstInput = function () { if (!state.claimed && state.loaded) api.gameplayStart(); };
  ["pointerdown", "keydown", "touchstart"].forEach(function (type) { window.addEventListener(type, firstInput, { capture: true, passive: true }); });
  if (!adapter.ownsVisibility) {
    document.addEventListener("visibilitychange", function () {
      if (document.hidden) { if (!state.claimed) api.gameplayStop(); silence(); }
      else unsilence();
    });
  }
  if (adapter.blockPageScroll) {
    window.addEventListener("keydown", function (event) {
      if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", " ", "Space"].indexOf(event.key) >= 0 || event.code === "Space") event.preventDefault();
    });
    window.addEventListener("wheel", function (event) { event.preventDefault(); }, { passive: false });
  }
})();
`;

const ADAPTERS: Record<BridgeConfig["portal"], string> = {
  poki: String.raw`(function () {
    var sdk = window.PokiSDK;
    if (!sdk) return { blockPageScroll: true };
    var ready = Promise.resolve().then(function () { return sdk.init(); }).catch(function () {});
    var later = function (name) { return function () { var args = arguments; ready.then(function () { sdk[name].apply(sdk, args); }); }; };
    return {
      blockPageScroll: true,
      loadingFinished: later("gameLoadingFinished"),
      gameplayStart: later("gameplayStart"),
      gameplayStop: later("gameplayStop"),
      commercialBreak: function (silence) { return ready.then(function () { return sdk.commercialBreak(silence); }); },
      rewardedBreak: function (silence) { return ready.then(function () { return sdk.rewardedBreak({ onStart: silence }); }); }
    };
  })()`,
  crazygames: String.raw`(function () {
    var root = window.CrazyGames;
    var sdk = root && root.SDK;
    if (!sdk) return { blockPageScroll: true };
    var ready = Promise.resolve().then(function () { return sdk.init(); }).then(function () { return true; }, function () { return false; });
    var ok = function () { return sdk.environment !== "disabled"; };
    var later = function (fn) { return function () { var args = arguments; ready.then(function (inited) { if (inited && ok()) fn.apply(null, args); }); }; };
    var ad = function (type, silence) {
      return ready.then(function (inited) {
        if (!inited || !ok()) return false;
        return new Promise(function (resolve) {
          sdk.ad.requestAd(type, {
            adStarted: function () { silence(); },
            adFinished: function () { resolve(true); },
            adError: function () { resolve(false); }
          });
        });
      });
    };
    return {
      blockPageScroll: true,
      start: later(function () { sdk.game.loadingStart(); }),
      loadingFinished: later(function () { sdk.game.loadingStop(); }),
      gameplayStart: later(function () { sdk.game.gameplayStart(); }),
      gameplayStop: later(function () { sdk.game.gameplayStop(); }),
      commercialBreak: function (silence) { return ad("midgame", silence); },
      rewardedBreak: function (silence) { return ad("rewarded", silence); },
      happyTime: later(function () { sdk.game.happytime(); })
    };
  })()`,
  youtube: String.raw`(function () {
    var yt = window.ytgame;
    if (!yt || !yt.game) return { ownsVisibility: true };
    var firstFrame = false;
    var markFirstFrame = function () { if (firstFrame) return; firstFrame = true; try { yt.game.firstFrameReady(); } catch (error) {} };
    var raf = window.requestAnimationFrame || function (fn) { return setTimeout(fn, 16); };
    raf(markFirstFrame);
    var audioOn = true;
    try { audioOn = yt.system.isAudioEnabled() !== false; } catch (error) {}
    return {
      ownsVisibility: true,
      start: function (api) {
        if (!audioOn) api._silence();
        try {
          yt.system.onPause(function () { api._pause(); });
          yt.system.onResume(function () { api._resume(); if (!audioOn) api._silence(); });
          yt.system.onAudioEnabledChange(function (enabled) { audioOn = enabled !== false; if (audioOn) api._unsilence(); else api._silence(); });
        } catch (error) {}
      },
      loadingFinished: function () { markFirstFrame(); yt.game.gameReady(); },
      audioEnabled: function () { return audioOn; }
    };
  })()`,
  telegram: String.raw`(function () {
    var tg = window.Telegram && window.Telegram.WebApp;
    if (!tg) return {};
    var at = function (v) { try { return tg.isVersionAtLeast(v); } catch (error) { return false; } };
    try { tg.ready(); } catch (error) {}
    try { tg.expand(); } catch (error) {}
    if (at("7.7")) { try { tg.disableVerticalSwipes(); } catch (error) {} }
    var mobile = ["android", "ios"].indexOf(tg.platform) >= 0;
    if (mobile && at("8.0")) { try { tg.requestFullscreen(); } catch (error) {} }
    if (at("6.9") && /^#[0-9a-fA-F]{6}$/.test(config.brandColor)) { try { tg.setHeaderColor(config.brandColor); tg.setBackgroundColor(config.brandColor); } catch (error) {} }
    var theme = tg.themeParams || {};
    var rootStyle = document.documentElement.style;
    Object.keys(theme).forEach(function (key) { rootStyle.setProperty("--gs-tg-" + key.replace(/_/g, "-"), theme[key]); });
    return {
      start: function (api) {
        if (at("6.1")) { try { tg.BackButton.onClick(function () { api._back(); }); } catch (error) {} }
        if (at("8.0")) {
          try {
            tg.onEvent("deactivated", function () { api._pause(); });
            tg.onEvent("activated", function () { api._resume(); });
          } catch (error) {}
        }
      },
      backButton: function (visible) { if (!at("6.1")) return; if (visible) tg.BackButton.show(); else tg.BackButton.hide(); },
      haptic: function (kind) {
        if (!at("6.1")) return;
        var h = tg.HapticFeedback;
        if (kind === "success" || kind === "warning" || kind === "error") h.notificationOccurred(kind);
        else if (kind === "select") h.selectionChanged();
        else h.impactOccurred(["light", "medium", "heavy", "rigid", "soft"].indexOf(kind) >= 0 ? kind : "light");
      }
    };
  })()`,
  discord: String.raw`(function () {
    var lib = window.GameSmithDiscord;
    var params = new URLSearchParams(window.location.search);
    if (!lib || !config.discordClientId || !params.get("frame_id")) return {};
    var sdk = null;
    try { sdk = new lib.DiscordSDK(config.discordClientId); } catch (error) { console.warn("[portal] Discord SDK", error); return {}; }
    var ready = sdk.ready().then(function () { return true; }, function (error) { console.warn("[portal] Discord handshake", error); return false; });
    return {
      start: function (api) { api.discord = sdk; api.discordReady = ready; }
    };
  })()`,
};

export function bridgeScript(config: BridgeConfig): string {
  const safeConfig = JSON.stringify(config).replace(/</g, "\\u003c");
  return CORE.replace("__CONFIG__", () => safeConfig).replace("__ADAPTER__", () => ADAPTERS[config.portal]);
}
