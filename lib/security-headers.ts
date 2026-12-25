export type SecurityHeaderOptions = {
  clerkPublishableKey?: string;
  clerkFrontendApi?: string;
  previewOrigin?: string;
  appUrl?: string;
  dev: boolean;
};

export type HeaderRule = { source: string; headers: { key: string; value: string }[] };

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
  const clerkProtect = ["https://challenges.cloudflare.com", "https://*.protect.clerk.com"];

  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": ["'self'", "'unsafe-inline'", ...(options.dev ? ["'unsafe-eval'"] : []), ...clerkHosts, ...clerkProtect],
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:", "https://img.clerk.com"],
    "font-src": ["'self'", "data:"],
    "connect-src": [
      "'self'",
      ...clerkHosts,
      "https://*.protect.clerk.com:*",
      ...(options.dev ? ["https://clerk-telemetry.com", "ws:", "wss:"] : []),
    ],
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

export const APP_PAGES = "/:path((?!play/[^/]+/b/).*)";

export function securityHeaders(options: SecurityHeaderOptions): HeaderRule[] {
  const common = [
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
    { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
  ];
  return [
    {
      source: APP_PAGES,
      headers: [
        ...common,
        { key: "Content-Security-Policy", value: contentSecurityPolicy(options, "'none'") },
        { key: "X-Frame-Options", value: "DENY" },
      ],
    },
    {
      source: "/preview-demo.html",
      headers: [
        { key: "Content-Security-Policy", value: contentSecurityPolicy(options, "'self'") },
        { key: "X-Frame-Options", value: "SAMEORIGIN" },
        { key: "X-Robots-Tag", value: "noindex, indexifembedded" },
      ],
    },
    {
      source: "/api/:path*",
      headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
    },
  ];
}
