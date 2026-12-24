import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ userId: null as string | null, headers: new Headers() }));
vi.mock("@clerk/nextjs/server", () => ({
  auth: async () => ({ userId: state.userId, orgId: null, redirectToSignIn: () => {} }),
  currentUser: async () => null,
  // proxy.ts wraps clerkMiddleware; the wrapped handler just says "passed".
  clerkMiddleware: () => async () => new Response("passed"),
}));
vi.mock("next/headers", () => ({ headers: async () => state.headers }));

import { NextRequest } from "next/server";

import { DELETE as unpublishRoute } from "@/app/api/games/[gameId]/publish/route";
import { GET as shipStateRoute } from "@/app/api/games/[gameId]/ship/route";
import { GET as versionsRoute } from "@/app/api/games/[gameId]/versions/route";
import { blocksUnsafeCrossOrigin, isCrossOriginRequest } from "@/lib/server/csrf";
import proxy from "@/proxy";

import { createGame, createUser } from "./support/factories";

const APP = "https://gamesmith.sanskarshukla.com";

function h(values: Record<string, string>) {
  return new Headers(values);
}

afterEach(() => {
  state.userId = null;
  state.headers = new Headers();
});

describe("isCrossOriginRequest", () => {
  it("trusts Sec-Fetch-Site: only same-origin and none pass", () => {
    expect(isCrossOriginRequest(h({ "sec-fetch-site": "same-origin" }), APP)).toBe(false);
    expect(isCrossOriginRequest(h({ "sec-fetch-site": "none" }), APP)).toBe(false);
    // A game preview on play-gamesmith.sanskarshukla.com is same-site, not same-origin.
    expect(isCrossOriginRequest(h({ "sec-fetch-site": "same-site", origin: "https://play-gamesmith.sanskarshukla.com" }), APP)).toBe(true);
    expect(isCrossOriginRequest(h({ "sec-fetch-site": "cross-site", origin: "https://evil.example" }), APP)).toBe(true);
    // Sec-Fetch-Site wins over a matching Origin.
    expect(isCrossOriginRequest(h({ "sec-fetch-site": "cross-site", origin: APP }), APP)).toBe(true);
  });

  it("falls back to Origin, compared with the app URL and the request's own host", () => {
    expect(isCrossOriginRequest(h({ origin: APP }), APP)).toBe(false);
    expect(isCrossOriginRequest(h({ origin: "http://localhost:3108", host: "localhost:3108" }), APP)).toBe(false);
    expect(isCrossOriginRequest(h({ origin: "https://play-gamesmith.sanskarshukla.com", host: "gamesmith.sanskarshukla.com" }), APP)).toBe(true);
    // Sandboxed frames (published games, previews) send Origin: null.
    expect(isCrossOriginRequest(h({ origin: "null" }), APP)).toBe(true);
  });

  it("lets non-browser clients through (no ambient cookies to abuse)", () => {
    expect(isCrossOriginRequest(h({}), APP)).toBe(false);
  });

  it("guards only state-changing API calls, and never signed webhooks", () => {
    const evil = h({ "sec-fetch-site": "same-site" });
    expect(blocksUnsafeCrossOrigin("POST", "/api/games/x/publish", evil, APP)).toBe(true);
    expect(blocksUnsafeCrossOrigin("DELETE", "/api/games/x/files/a.ts", evil, APP)).toBe(true);
    expect(blocksUnsafeCrossOrigin("GET", "/api/games/x/files", evil, APP)).toBe(false);
    expect(blocksUnsafeCrossOrigin("POST", "/api/webhooks/polar", evil, APP)).toBe(false);
    expect(blocksUnsafeCrossOrigin("POST", "/g/x", evil, APP)).toBe(false);
  });
});

describe("cross-origin requests with a valid session", () => {
  it("proxy.ts refuses a same-site POST to the API before any handler runs", async () => {
    const attack = new NextRequest("http://localhost:3108/api/games/x/publish", {
      method: "POST",
      headers: { "sec-fetch-site": "same-site", origin: "http://127.0.0.1:4101" },
    });
    const refused = (await proxy(attack, {} as never)) as Response;
    expect(refused.status).toBe(403);

    const own = new NextRequest("http://localhost:3108/api/games/x/publish", { method: "POST", headers: { "sec-fetch-site": "same-origin" } });
    expect(await ((await proxy(own, {} as never)) as Response).text()).toBe("passed");
  });

  it("route handlers treat them as signed out (requireApiUser and the ship routes)", async () => {
    await createUser("user_a");
    const game = await createGame("user_a", { visibility: "link" });
    const ctx = { params: Promise.resolve({ gameId: game.id }) };
    state.userId = "user_a";

    state.headers = h({ "sec-fetch-site": "same-origin" });
    expect((await versionsRoute(new Request("http://x"), ctx)).status).toBe(200);
    expect((await shipStateRoute(new Request("http://x"), ctx)).status).toBe(200);

    // A game preview (same-site) or a published game (Origin: null) riding the owner's cookie.
    for (const evil of [h({ "sec-fetch-site": "same-site" }), h({ origin: "null" })]) {
      state.headers = evil;
      expect((await versionsRoute(new Request("http://x"), ctx)).status).toBe(401);
      expect((await unpublishRoute(new Request("http://x", { method: "DELETE" }), ctx)).status).toBe(401);
      expect((await shipStateRoute(new Request("http://x"), ctx)).status).toBe(404);
    }
  });
});
