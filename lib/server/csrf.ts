/**
 * Cross-site request checks for cookie-authenticated endpoints.
 *
 * The app shares its registrable domain with untrusted neighbours (game
 * previews on play-gamesmith.<domain>, and other apps on the same parent
 * domain). Those are *same-site*, so SameSite=Lax session cookies ride along
 * on requests they send to the app. Route handlers therefore refuse any
 * browser request that did not come from the app's own origin:
 *
 *   - `Sec-Fetch-Site` (set by the browser, scripts can't forge it): only
 *     "same-origin" and "none" (typed URL, bookmark) pass;
 *   - otherwise `Origin`, when present, must be the app's origin.
 *
 * Requests with neither header (curl, server-to-server) carry no ambient
 * browser cookies an attacker could abuse, so they pass and auth decides.
 * Pure: shared by proxy.ts, lib/auth.ts and tests.
 */

export type OriginSource = { get(name: string): string | null };

/** Origins this request may come from: the configured app URL and the origin the request was sent to. */
export function allowedOrigins(headers: OriginSource, appUrl: string | undefined): Set<string> {
  const out = new Set<string>();
  if (appUrl) {
    try {
      out.add(new URL(appUrl).origin);
    } catch {
      /* ignored: env validation reports it */
    }
  }
  const host = headers.get("x-forwarded-host")?.split(",")[0]?.trim() || headers.get("host")?.trim();
  if (host) {
    const proto = headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || (appUrl?.startsWith("https://") ? "https" : "http");
    for (const p of new Set([proto, "https", "http"])) {
      try {
        out.add(new URL(`${p}://${host}`).origin);
      } catch {
        /* malformed host header */
      }
    }
  }
  return out;
}

/** True when a browser sent this request from another origin (cross-site or same-site). */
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

/**
 * For proxy.ts: API calls that change state must come from the app itself.
 * Webhooks are server-to-server (signed) and exempt.
 */
export function blocksUnsafeCrossOrigin(method: string, pathname: string, headers: OriginSource, appUrl: string | undefined): boolean {
  if (SAFE_METHODS.has(method.toUpperCase())) return false;
  if (!pathname.startsWith("/api/") || pathname.startsWith("/api/webhooks/") || isPublicPlayApi(pathname)) return false;
  return isCrossOriginRequest(headers, appUrl);
}
