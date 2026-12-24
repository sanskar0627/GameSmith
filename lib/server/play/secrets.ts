import "server-only";

import { createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";

import { keyring } from "@/lib/server/keys";

export const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

let cached: { source: Buffer; key: Buffer } | undefined;

function playKey(): Buffer {
  const ring = keyring();
  const oldest = Math.min(...ring.keys.keys());
  const source = ring.keys.get(oldest)!;
  if (cached?.source !== source) {
    cached = { source, key: Buffer.from(hkdfSync("sha256", source, Buffer.alloc(0), "gamesmith-play-services-v1", 32)) };
  }
  return cached.key;
}

function mac(purpose: string, value: string): Buffer {
  return createHmac("sha256", playKey()).update(`${purpose}\n${value}`).digest();
}

export type SessionClaims = { sid: string; pid: string; gid: string; iat: number };

export function signSessionToken(claims: SessionClaims): string {
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  return `v1.${payload}.${mac("session", payload).toString("base64url")}`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function verifySessionToken(token: unknown, now = Date.now()): SessionClaims | null {
  if (typeof token !== "string" || token.length > 400) return null;
  const [version, payload, signature] = token.split(".");
  if (version !== "v1" || !payload || !signature) return null;
  const expected = mac("session", payload);
  const given = Buffer.from(signature, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  let claims: unknown;
  try {
    claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  const c = claims as Partial<SessionClaims>;
  if (typeof c.sid !== "string" || typeof c.pid !== "string" || typeof c.gid !== "string" || typeof c.iat !== "number") return null;
  if (!UUID.test(c.sid) || !UUID.test(c.pid) || !UUID.test(c.gid)) return null;
  if (c.iat > now + 60_000 || now - c.iat > SESSION_TTL_MS) return null;
  return { sid: c.sid, pid: c.pid, gid: c.gid, iat: c.iat };
}

export function deviceHash(gameId: string, deviceId: string): string {
  return createHash("sha256").update(`gamesmith-player\n${gameId}\n${deviceId}`).digest("base64url");
}

export function utcDay(at: Date | number): string {
  return new Date(at).toISOString().slice(0, 10);
}

export function weekStart(at: Date | number): string {
  const d = new Date(at);
  const monday = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return utcDay(monday);
}

export function ipKey(ip: string, at: Date | number = Date.now()): string {
  return mac(`ip:${utcDay(at)}`, ip).subarray(0, 12).toString("base64url");
}

export function dailySeed(gameId: string, day: string): number {
  return mac("daily-seed", `${gameId}\n${day}`).readUInt32BE(0);
}

export function newPublicKey(): string {
  return `pk_${randomBytes(18).toString("base64url")}`;
}
