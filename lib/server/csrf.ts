export type OriginSource = { get(name: string): string | null };

export function allowedOrigins(headers: OriginSource, appUrl: string | undefined): Set<string> {
  const out = new Set<string>();
  if (appUrl) {
    try {
      out.add(new URL(appUrl).origin);
    } catch {
    }
  }
  const host = headers.get("x-forwarded-host")?.split(",")[0]?.trim() || headers.get("host")?.trim();
  if (host) {
    const proto = headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || (appUrl?.startsWith("https://") ? "https" : "http");
    for (const p of new Set([proto, "https", "http"])) {
      try {
        out.add(new URL(`${p}://${host}`).origin);
      } catch {
      }
    }
  }
  return out;
}

export function isCrossOriginRequest(headers: OriginSource, appUrl: string | undefined): boolean {
  const site = headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (site) return site !== "same-origin" && site !== "none";
  const origin = headers.get("origin")?.trim();
  if (!origin) return false;
  if (origin === "null") return true;
  return !allowedOrigins(headers, appUrl).has(origin);
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export const PUBLIC_PLAY_API_PREFIX = "/api/v1/play/";

export function isPublicPlayApi(pathname: string): boolean {
  return pathname.startsWith(PUBLIC_PLAY_API_PREFIX) && !pathname.includes("/../") && !pathname.includes("%2e") && !pathname.includes("%2E");
}

export function blocksUnsafeCrossOrigin(method: string, pathname: string, headers: OriginSource, appUrl: string | undefined): boolean {
  if (SAFE_METHODS.has(method.toUpperCase())) return false;
  if (!pathname.startsWith("/api/") || pathname.startsWith("/api/webhooks/") || isPublicPlayApi(pathname)) return false;
  return isCrossOriginRequest(headers, appUrl);
}
