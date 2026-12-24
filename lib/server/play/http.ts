import "server-only";

import { serverEnv } from "@/lib/env";
import { clientIp, RateLimiter, type RateLimitResult } from "@/lib/server/rate-limit";

import { gameAllowsOrigin } from "./origins";
import { ipKey } from "./secrets";

export class PlayError extends Error {
  constructor(
    readonly status: 400 | 401 | 403 | 404 | 409 | 413 | 415 | 422 | 429,
    message: string,
    readonly extra: Record<string, unknown> = {},
    readonly retryAfterMs = 0,
  ) {
    super(message);
    this.name = "PlayError";
  }
}

export const NATIVE_ORIGINS = ["capacitor://localhost", "ionic://localhost", "https://localhost", "http://localhost"];

function originOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

export function playOrigins(env: { NEXT_PUBLIC_APP_URL: string; PUBLISH_CONTENT_ORIGIN?: string }): Set<string> {
  const out = new Set<string>(["null", ...NATIVE_ORIGINS]);
  for (const url of [env.NEXT_PUBLIC_APP_URL, env.PUBLISH_CONTENT_ORIGIN]) {
    const origin = originOf(url);
    if (origin) out.add(origin);
  }
  return out;
}

export type OriginDecision = { allowed: true; corsOrigin: string | null } | { allowed: false };

export function checkPlayOrigin(origin: string | null, allowed: Set<string>): OriginDecision {
  if (origin === null) return { allowed: true, corsOrigin: null };
  const value = origin.trim();
  return allowed.has(value) ? { allowed: true, corsOrigin: value } : { allowed: false };
}

export function corsHeaders(corsOrigin: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    vary: "Origin",
  };
  if (corsOrigin) {
    headers["access-control-allow-origin"] = corsOrigin;
    headers["access-control-allow-methods"] = "GET, POST, OPTIONS";
    headers["access-control-allow-headers"] = "content-type, authorization";
    headers["access-control-max-age"] = "600";
  }
  return headers;
}

export const MAX_BODY_BYTES = 96 * 1024;

export async function readJsonBody(request: Request, maxBytes: number): Promise<unknown> {
  const declared = Number(request.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > maxBytes) throw new PlayError(413, "Request body is too large.");
  if (!request.body) throw new PlayError(400, "Send a JSON body.");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new PlayError(413, "Request body is too large.");
    }
    chunks.push(value);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  try {
    return JSON.parse(text);
  } catch {
    throw new PlayError(400, "Send a JSON body.");
  }
}

export function bearerToken(request: Request, body: unknown): unknown {
  const header = request.headers.get("authorization");
  if (header?.startsWith("Bearer ")) return header.slice(7).trim();
  if (body && typeof body === "object" && "token" in body) return (body as { token: unknown }).token;
  return undefined;
}

const ipLimiter = new RateLimiter({ name: "play-ip", limit: 600, windowMs: 60_000 });

export async function limit(limiter: RateLimiter, key: string, message = "Slow down a little."): Promise<void> {
  const result: RateLimitResult = await limiter.check(key);
  if (!result.ok) throw new PlayError(429, message, {}, result.retryAfterMs);
}

export type PlayContext = { ip: string };

async function decideOrigin(request: Request, gameId: string): Promise<OriginDecision> {
  const origin = request.headers.get("origin");
  const decision = checkPlayOrigin(origin, playOrigins(serverEnv()));
  if (decision.allowed || origin === null) return decision;
  const value = origin.trim();
  return (await gameAllowsOrigin(gameId, value).catch(() => false)) ? { allowed: true, corsOrigin: value } : { allowed: false };
}

export async function handlePlay(request: Request, gameId: string, handler: (context: PlayContext) => Promise<unknown>): Promise<Response> {
  const decision = await decideOrigin(request, gameId);
  if (!decision.allowed) {
    return Response.json({ error: "This site can't use this game's GameSmith services. The game's owner can allow it in Ship, Web portals." }, { status: 403, headers: corsHeaders(null) });
  }
  const headers = corsHeaders(decision.corsOrigin);
  try {
    const ip = ipKey(clientIp(request.headers));
    await limit(ipLimiter, ip);
    const data = await handler({ ip });
    return Response.json(data, { headers });
  } catch (error) {
    if (error instanceof PlayError) {
      if (error.status === 429) headers["retry-after"] = String(Math.max(1, Math.ceil(error.retryAfterMs / 1000)));
      return Response.json({ error: error.message, ...error.extra }, { status: error.status, headers });
    }
    console.error("[play] request failed", error);
    return Response.json({ error: "Something went wrong. Try again." }, { status: 500, headers });
  }
}

export async function playPreflight(request: Request, { params }: { params: Promise<{ gameId: string }> }): Promise<Response> {
  const { gameId } = await params;
  const decision = await decideOrigin(request, gameId);
  if (!decision.allowed) return new Response(null, { status: 403, headers: corsHeaders(null) });
  return new Response(null, { status: 204, headers: corsHeaders(decision.corsOrigin) });
}
