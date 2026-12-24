import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@clerk/nextjs/server", () => ({ auth: async () => ({ userId: null }), currentUser: async () => null }));
vi.mock("next/cache", () => ({ refresh: vi.fn(), revalidatePath: vi.fn() }));

import { GET as boardRoute, OPTIONS as boardPreflight } from "@/app/api/v1/play/[gameId]/leaderboards/[board]/route";
import { OPTIONS as sessionPreflight, POST as sessionRoute } from "@/app/api/v1/play/[gameId]/session/route";
import { db } from "@/lib/db";
import { gameServices } from "@/lib/db/schema";
import { setupSteps } from "@/lib/portals/steps";
import { GameNotFoundError } from "@/lib/server/games/access";
import { publishGame } from "@/lib/server/games/publish";
import { LocalDiskStorage, setBuildStorageForTests } from "@/lib/server/games/storage";
import { AllowedOriginsError, allowedOriginsFor, clearAllowedOriginsCache, setAllowedOrigins } from "@/lib/server/play/origins";
import { portalPackage } from "@/lib/server/portals/package";
import { portalsState } from "@/lib/server/portals/service";
import { MemoryRateLimitStore, setRateLimitStoreForTests } from "@/lib/server/rate-limit";
import { SandboxClient } from "@/lib/server/sandbox/client";
import { setSandboxClientForTests } from "@/lib/server/sandbox/service";
import { pwaIndexHtml } from "@/lib/server/ship/pwa";
import {
  discordActivityOrigin,
  MAX_ALLOWED_ORIGINS,
  normalizeAllowedOrigin,
  normalizeAllowedOrigins,
  originAllowed,
  originPresets,
  VETTED_ORIGIN_PATTERNS,
} from "@/lib/services/origins";

import { fakeManager } from "./support/fake-manager";
import { createGame, createUser } from "./support/factories";

describe("allowed origin validation", () => {
  it("accepts exact https origins and normalizes them", () => {
    expect(normalizeAllowedOrigin("https://games.example.com")).toEqual({ ok: true, origin: "https://games.example.com" });
    expect(normalizeAllowedOrigin("  HTTPS://Games.Example.COM/ ")).toEqual({ ok: true, origin: "https://games.example.com" });
    expect(normalizeAllowedOrigin("https://my-game.pages.dev:8443")).toEqual({ ok: true, origin: "https://my-game.pages.dev:8443" });
    expect(normalizeAllowedOrigin("https://xn--bcher-kva.example")).toEqual({ ok: true, origin: "https://xn--bcher-kva.example" });
  });

  it("accepts only the vetted portal patterns as wildcards", () => {
    for (const pattern of VETTED_ORIGIN_PATTERNS) expect(normalizeAllowedOrigin(pattern)).toEqual({ ok: true, origin: pattern });
    for (const bad of ["*", "https://*", "https://*.example.com", "https://*.com", "*.itch.zone", "http://*.itch.zone", "https://*.*.itch.zone", "https://a*.crazygames.com"]) {
      expect(normalizeAllowedOrigin(bad).ok, bad).toBe(false);
    }
  });

  it("refuses everything that isn't a plain public https origin", () => {
    for (const bad of [
      "",
      "null",
      "http://games.example.com",
      "games.example.com",
      "ftp://games.example.com",
      "https://games.example.com/play",
      "https://games.example.com/?a=1",
      "https://games.example.com/#x",
      "https://user:pass@games.example.com",
      "https://localhost",
      "https://app.localhost",
      "https://127.0.0.1",
      "https://[::1]",
      "https://com",
      "https://bad_host.example.com",
      "https://example.123",
      "javascript:alert(1)",
      "data:text/html,hi",
      `https://${"a".repeat(200)}.com`,
    ]) {
      expect(normalizeAllowedOrigin(bad).ok, bad).toBe(false);
    }
  });

  it("dedupes and caps the list", () => {
    expect(normalizeAllowedOrigins(["https://a.example.com", "https://A.example.com/", "https://*.itch.zone"])).toEqual({ ok: true, origins: ["https://a.example.com", "https://*.itch.zone"] });
    const many = Array.from({ length: MAX_ALLOWED_ORIGINS + 1 }, (_, i) => `https://g${i}.example.com`);
    expect(normalizeAllowedOrigins(many).ok).toBe(false);
    expect(normalizeAllowedOrigins(["https://ok.example.com", "http://nope.example.com"])).toMatchObject({ ok: false, index: 1 });
  });
});

describe("origin matching", () => {
  it("matches the itch.io and CrazyGames patterns on https subdomains only", () => {
    const list = ["https://*.itch.zone", "https://*.crazygames.com"];
    for (const origin of ["https://html-classic.itch.zone", "https://html.itch.zone", "https://a.b.itch.zone", "https://games.crazygames.com", "https://x.game-files.crazygames.com"]) {
      expect(originAllowed(origin, list), origin).toBe(true);
    }
    for (const origin of [
      "https://itch.zone",
      "http://html.itch.zone",
      "https://evilitch.zone",
      "https://html.itch.zone.evil.com",
      "https://html.itch.zone:8443",
      "https://crazygames.com",
      "capacitor://app.crazygames.com",
      "https://notcrazygames.com",
      "null",
    ]) {
      expect(originAllowed(origin, list), origin).toBe(false);
    }
  });

  it("matches exact entries exactly", () => {
    expect(originAllowed("https://games.example.com", ["https://games.example.com"])).toBe(true);
    expect(originAllowed("https://evil.games.example.com", ["https://games.example.com"])).toBe(false);
    expect(originAllowed("https://games.example.com:444", ["https://games.example.com"])).toBe(false);
  });

  it("builds the Discord activity origin from the application id", () => {
    expect(discordActivityOrigin("123456789012345678")).toBe("https://123456789012345678.discordsays.com");
    expect(discordActivityOrigin("12")).toBeNull();
    expect(discordActivityOrigin("evil.com/1234567890123456789")).toBeNull();
    const presets = originPresets({ discordClientId: "123456789012345678" });
    expect(presets.find((p) => p.id === "discord")!.origins).toEqual(["https://123456789012345678.discordsays.com"]);
    expect(presets.find((p) => p.id === "poki")).toMatchObject({ kind: "blocked", origins: [] });
    expect(presets.find((p) => p.id === "youtube")).toMatchObject({ kind: "blocked", origins: [] });
    expect(originPresets({}).find((p) => p.id === "discord")!.origins).toEqual([]);
    for (const preset of presets) for (const origin of preset.origins) expect(normalizeAllowedOrigin(origin).ok, origin).toBe(true);
  });
});

describe("per-game allowed origins on the play API", () => {
  beforeEach(() => {
    setSandboxClientForTests(new SandboxClient("http://manager:4100", "t", fakeManager().fetchImpl));
    setBuildStorageForTests(new LocalDiskStorage(mkdtempSync(path.join(tmpdir(), "origins-"))));
    setRateLimitStoreForTests(new MemoryRateLimitStore());
    clearAllowedOriginsCache();
  });
  afterEach(() => {
    setSandboxClientForTests(null);
    setBuildStorageForTests(null);
    setRateLimitStoreForTests(null);
  });

  async function published(owner: string) {
    await createUser(owner);
    const game = await createGame(owner, { currentVersion: 1 });
    await publishGame(owner, game.id);
    const [row] = await db().select().from(gameServices).where(eq(gameServices.gameId, game.id));
    return { gameId: game.id, key: row!.publicKey };
  }

  const ctx = (gameId: string) => ({ params: Promise.resolve({ gameId }) });
  const open = (gameId: string, key: string, origin: string) =>
    sessionRoute(
      new Request(`http://localhost:3000/api/v1/play/${gameId}/session`, {
        method: "POST",
        headers: { "content-type": "text/plain;charset=UTF-8", origin },
        body: JSON.stringify({ key, deviceId: "device-aaaaaaaaaaaaaaaa" }),
      }),
      ctx(gameId),
    );

  it("refuses a portal origin until the owner allows it, then answers with CORS for that origin only", async () => {
    const { gameId, key } = await published("owner");
    const other = await published("other");
    const itch = "https://html-classic.itch.zone";
    expect((await open(gameId, key, itch)).status).toBe(403);

    expect(await setAllowedOrigins("owner", gameId, ["https://*.itch.zone", "https://games.example.com/"])).toEqual(["https://*.itch.zone", "https://games.example.com"]);
    const ok = await open(gameId, key, itch);
    expect(ok.status).toBe(200);
    expect(ok.headers.get("access-control-allow-origin")).toBe(itch);
    expect(ok.headers.get("access-control-allow-credentials")).toBeNull();
    expect((await open(gameId, key, "https://games.example.com")).status).toBe(200);
    expect((await open(gameId, key, "https://evil.example.com")).status).toBe(403);
    expect((await open(gameId, key, "https://html-classic.itch.zone.evil.com")).status).toBe(403);
    expect((await open(other.gameId, other.key, itch)).status).toBe(403);

    const pre = await sessionPreflight(new Request(`http://localhost:3000/api/v1/play/${gameId}/session`, { method: "OPTIONS", headers: { origin: itch } }), ctx(gameId));
    expect(pre.status).toBe(204);
    expect(pre.headers.get("access-control-allow-origin")).toBe(itch);
    const board = await boardRoute(new Request(`http://localhost:3000/api/v1/play/${gameId}/leaderboards/main?key=${key}`, { headers: { origin: "https://games.example.com" } }), { params: Promise.resolve({ gameId, board: "main" }) });
    expect(board.status).toBe(200);
    const badPre = await boardPreflight(new Request(`http://localhost:3000/api/v1/play/${gameId}/leaderboards/main`, { method: "OPTIONS", headers: { origin: "https://evil.example.com" } }), { params: Promise.resolve({ gameId, board: "main" }) });
    expect(badPre.status).toBe(403);

    await setAllowedOrigins("owner", gameId, []);
    expect((await open(gameId, key, itch)).status).toBe(403);
  });

  it("only the owner can change the list, and a bad entry changes nothing", async () => {
    const { gameId } = await published("owner");
    await createUser("intruder");
    await expect(setAllowedOrigins("intruder", gameId, ["https://evil.example.com"])).rejects.toBeInstanceOf(GameNotFoundError);
    await setAllowedOrigins("owner", gameId, ["https://games.example.com"]);
    await expect(setAllowedOrigins("owner", gameId, ["https://games.example.com", "https://*.example.com"])).rejects.toBeInstanceOf(AllowedOriginsError);
    clearAllowedOriginsCache();
    expect(await allowedOriginsFor(gameId)).toEqual(["https://games.example.com"]);
    expect(await allowedOriginsFor("not-a-uuid")).toEqual([]);
  });

  it("portal state lists the allowed sites and presets", async () => {
    const { gameId } = await published("owner");
    await setAllowedOrigins("owner", gameId, ["https://*.crazygames.com"]);
    const state = await portalsState("owner", gameId);
    expect(state.online.origins).toEqual(["https://*.crazygames.com"]);
    expect(state.online.presets.map((p) => p.id)).toEqual(["itch", "crazygames", "discord", "telegram", "pwa", "poki", "youtube"]);
    expect(state.online.servicesPortals.sort()).toEqual(["crazygames", "discord", "itch", "telegram"]);
  });
});

describe("services meta in packages", () => {
  const html = `<!doctype html><html><head><meta charset="utf-8" /><title>G</title></head><body><script type="module" src="./assets/index.js"></script></body></html>`;
  const web = () => [
    { path: "index.html", data: Buffer.from(html) },
    { path: "assets/index.js", data: Buffer.from("console.log(1)") },
  ];
  const services = { api: "https://gamesmith.example/api/v1/play", game: "00000000-0000-4000-8000-000000000001", key: "pk_test" };
  const index = async (portal: Parameters<typeof portalPackage>[0]["portal"], settings = {}) => {
    const pkg = await portalPackage({ portal, web: web(), title: "G", brandColor: "#123456", settings, services });
    return pkg.entries.find((e) => e.path === "index.html")!.data.toString("utf8");
  };
  const meta = (text: string) => {
    const match = /<meta name="gamesmith-services" content="([^"]+)"/.exec(text);
    return match ? (JSON.parse(match[1]!.replace(/&quot;/g, '"').replace(/&amp;/g, "&")) as Record<string, string>) : null;
  };

  it("points itch.io, CrazyGames and Telegram at the API, and Discord through its URL mapping", async () => {
    for (const portal of ["itch", "crazygames", "telegram"] as const) expect(meta(await index(portal)), portal).toEqual({ ...services, platform: "web" });
    expect(meta(await index("discord", { discordClientId: "123456789012345678" }))).toEqual({ ...services, api: "/gamesmith/api/v1/play", platform: "web" });
  });

  it("leaves Poki and YouTube Playables local, since they block outside requests", async () => {
    expect(meta(await index("poki"))).toBeNull();
    expect(meta(await index("youtube"))).toBeNull();
  });

  it("adds the URL mapping and allow-list steps to the setup text", () => {
    expect(setupSteps("discord", { discordClientId: "123456789012345678" }, "gamesmith.example").join("\n")).toContain("prefix /gamesmith, target gamesmith.example");
    expect(setupSteps("telegram", {}, "gamesmith.example").join("\n")).toContain("Online features");
    expect(setupSteps("poki", {}, "gamesmith.example").join("\n")).not.toContain("Online features");
    expect(setupSteps("itch", {}).join("\n")).not.toContain("Online features");
  });

  it("puts the services meta in the PWA's index.html", () => {
    const out = pwaIndexHtml(html, { appName: "G", shortName: "G", description: "", brandColor: "#123456", orientation: "landscape", services });
    expect(meta(out)).toEqual({ ...services, platform: "web" });
    expect(meta(pwaIndexHtml(html, { appName: "G", shortName: "G", description: "", brandColor: "#123456", orientation: "landscape" }))).toBeNull();
  });
});
