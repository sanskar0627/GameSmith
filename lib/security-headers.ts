/**
 * HTTP security headers for the GameSmith app origin. Imported by
 * next.config.ts, so it runs at build time: the Clerk host and the preview
 * origin come from the build environment (they are public values, and
 * NEXT_PUBLIC_* are inlined at build time anyway).
 *
 * The CSP is static (no nonces) so pages can stay statically rendered.
 * Next.js inlines its bootstrap scripts, which is why script-src keeps
 * 'unsafe-inline'; everything else is pinned to known origins.
 */

export type SecurityHeaderOptions = {
  /** NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: the Clerk Frontend API host is encoded in it. */
  clerkPublishableKey?: string;
  /** NEXT_PUBLIC_CLERK_PROXY_URL / a custom Clerk domain, when Clerk is served from elsewhere. */
  clerkFrontendApi?: string;
  /** SANDBOX_PREVIEW_ORIGIN: where game previews are framed from. */
  previewOrigin?: string;
  /** NEXT_PUBLIC_APP_URL: decides upgrade-insecure-requests. */
  appUrl?: string;
  dev: boolean;
};

export type HeaderRule = { source: string; headers: { key: string; value: string }[] };

/** pk_test_<base64("happy-cat-1.clerk.accounts.dev$")> -> "https://happy-cat-1.clerk.accounts.dev" */
export function clerkFrontendApiOrigin(publishableKey: string | undefined): string | undefined {
  const match = publishableKey?.trim().match(/^pk_(?:test|live)_(.+)$/);
  if (!match) return undefined;
  try {
    const host = Buffer.from(match[1], "base64").toString("utf8").replace(/\$$/, "");
    if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host)) return undefined;
    return `https://${host}`;
  } catch {
    return undefined;
  }
}

function origin(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    return new URL(value).origin;
  } catch {
    return undefined;
  }
}

export function contentSecurityPolicy(options: SecurityHeaderOptions, frameAncestors: string): string {
  const clerk = origin(options.clerkFrontendApi) ?? clerkFrontendApiOrigin(options.clerkPublishableKey);
  const preview = origin(options.previewOrigin);
  const clerkHosts = clerk ? [clerk] : [];
  // Clerk bot protection (Cloudflare Turnstile) and fraud protection.
  const clerkProtect = ["https://challenges.cloudflare.com", "https://*.protect.clerk.com"];

  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": ["'self'", "'unsafe-inline'", ...(options.dev ? ["'unsafe-eval'"] : []), ...clerkHosts, ...clerkProtect],
    // Clerk and the UI use runtime CSS-in-JS / style attributes.
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:", "https://img.clerk.com"],
    "font-src": ["'self'", "data:"],
    "connect-src": [
      "'self'",
      ...clerkHosts,
      "https://*.protect.clerk.com:*",
      ...(options.dev ? ["https://clerk-telemetry.com", "ws:", "wss:"] : []),
    ],
    // Previews come from the separate content origin; the demo build from this one.
    "frame-src": ["'self'", ...(preview ? [preview] : []), ...clerkProtect],
    "worker-src": ["'self'", "blob:"],
    "media-src": ["'self'", "data:", "blob:"],
    "manifest-src": ["'self'"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "frame-ancestors": [frameAncestors],
  };
  const parts = Object.entries(directives).map(([name, values]) => `${name} ${values.join(" ")}`);
  if (!options.dev && options.appUrl?.startsWith("https://")) parts.push("upgrade-insecure-requests");
  return parts.join("; ");
}

/** Header rule source for every path except published game content. */
export const APP_PAGES = "/:path((?!play/[^/]+/b/).*)";

export function securityHeaders(options: SecurityHeaderOptions): HeaderRule[] {
  const common = [
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    // Fullscreen, gamepad and autoplay stay at their defaults so the preview iframe can be granted them.
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()" },
    // OAuth and checkout may open popups; keep their opener.
    { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
  ];
  return [
    {
      // Everything except published game files (app/play/[gameId]/b/...). Those set
      // their own CSP (with the `sandbox` directive and frame-ancestors for /play);
      // headers from next.config replace a route's headers of the same name, so
      // matching them here would drop the sandbox and forbid /play from framing them.
      source: APP_PAGES,
      headers: [
        ...common,
        { key: "Content-Security-Policy", value: contentSecurityPolicy(options, "'none'") },
        { key: "X-Frame-Options", value: "DENY" },
      ],
    },
    {
      // The demo build is framed by the app's own pages (landing, /play, demo workspace).
      // Later rules override earlier ones for the same header.
      source: "/preview-demo.html",
      headers: [
        { key: "Content-Security-Policy", value: contentSecurityPolicy(options, "'self'") },
        { key: "X-Frame-Options", value: "SAMEORIGIN" },
      ],
    },
  ];
}
