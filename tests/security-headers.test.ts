import { describe, expect, it } from "vitest";

import { getPathMatch } from "next/dist/shared/lib/router/utils/path-match";

import { contentHeaders } from "@/lib/server/games/content";
import { APP_PAGES, clerkFrontendApiOrigin, contentSecurityPolicy, securityHeaders } from "@/lib/security-headers";

const pk = `pk_test_${Buffer.from("happy-cat-1.clerk.accounts.dev$").toString("base64")}`;

function directive(csp: string, name: string): string[] {
  const part = csp.split("; ").find((p) => p.startsWith(`${name} `));
  return part ? part.split(" ").slice(1) : [];
}

describe("security headers", () => {
  it("reads the Clerk Frontend API host from the publishable key", () => {
    expect(clerkFrontendApiOrigin(pk)).toBe("https://happy-cat-1.clerk.accounts.dev");
    expect(clerkFrontendApiOrigin(`pk_live_${Buffer.from("clerk.gamesmith.app$").toString("base64")}`)).toBe("https://clerk.gamesmith.app");
    expect(clerkFrontendApiOrigin("nonsense")).toBeUndefined();
    expect(clerkFrontendApiOrigin(`pk_test_${Buffer.from("evil host'; script-src *").toString("base64")}`)).toBeUndefined();
  });

  it("allows Clerk and the preview origin, and nothing broader, in production", () => {
    const csp = contentSecurityPolicy(
      { clerkPublishableKey: pk, previewOrigin: "https://preview.gsbox.dev/", appUrl: "https://gamesmith.app", dev: false },
      "'none'",
    );
    expect(directive(csp, "script-src")).toEqual(
      expect.arrayContaining(["'self'", "https://happy-cat-1.clerk.accounts.dev", "https://challenges.cloudflare.com"]),
    );
    expect(directive(csp, "script-src")).not.toContain("'unsafe-eval'");
    expect(directive(csp, "connect-src")).toContain("https://happy-cat-1.clerk.accounts.dev");
    expect(directive(csp, "frame-src")).toEqual(expect.arrayContaining(["'self'", "https://preview.gsbox.dev"]));
    expect(directive(csp, "frame-ancestors")).toEqual(["'none'"]);
    expect(directive(csp, "object-src")).toEqual(["'none'"]);
    expect(csp).toContain("upgrade-insecure-requests");
    expect(csp).not.toMatch(/(^|\s)\*(\s|;|$)/);
  });

  it("adds eval and dev sockets only in development", () => {
    const csp = contentSecurityPolicy({ clerkPublishableKey: pk, dev: true, appUrl: "http://localhost:3000" }, "'none'");
    expect(directive(csp, "script-src")).toContain("'unsafe-eval'");
    expect(directive(csp, "connect-src")).toContain("ws:");
    expect(csp).not.toContain("upgrade-insecure-requests");
  });

  it("forbids framing the app, except the demo build by the app itself", () => {
    const rules = securityHeaders({ clerkPublishableKey: pk, dev: false });
    const all = rules.find((r) => r.source === APP_PAGES)!;
    const demo = rules.find((r) => r.source === "/preview-demo.html")!;
    const get = (r: typeof all, k: string) => r.headers.find((h) => h.key === k)?.value;
    expect(get(all, "X-Frame-Options")).toBe("DENY");
    expect(get(all, "X-Content-Type-Options")).toBe("nosniff");
    expect(get(all, "Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(get(all, "Permissions-Policy")).toContain("camera=()");
    expect(get(demo, "X-Frame-Options")).toBe("SAMEORIGIN");
    expect(directive(get(demo, "Content-Security-Policy")!, "frame-ancestors")).toEqual(["'self'"]);
    // The demo rule comes last so it wins for that path.
    expect(rules.indexOf(demo)).toBeGreaterThan(rules.indexOf(all));
  });

  it("leaves published game files to their own sandboxed CSP", () => {
    // Same matcher Next.js uses for next.config headers. A header from next.config
    // replaces the route's header of the same name, so the app CSP (frame-ancestors
    // 'none', no sandbox) must never apply to game content.
    const matches = getPathMatch(APP_PAGES, { removeUnnamedParams: true, strict: true });
    for (const path of ["/", "/games", "/g/abc/ship", "/api/games/x/files", "/play/abc", "/legal/slug", "/install/token"]) {
      expect(matches(path), path).toBeTruthy();
    }
    for (const path of ["/play/abc/b/key", "/play/abc/b/key/index.html", "/play/abc/b/key/assets/index-1.js"]) {
      expect(matches(path), path).toBeFalsy();
    }
    const csp = contentHeaders("index.html", "https://gamesmith.app")["content-security-policy"];
    expect(directive(csp, "sandbox")).toEqual(["allow-scripts", "allow-pointer-lock"]);
    expect(directive(csp, "frame-ancestors")).toEqual(["'self'", "https://gamesmith.app"]);
  });
});
