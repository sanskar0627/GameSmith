import "server-only";

import { createPrivateKey, sign } from "node:crypto";

/**
 * App Store Connect API keys (.p8 + key id + issuer id). GameSmith stores
 * them (sealed) so the iOS setup can check them and hand the owner exactly
 * the secrets their GitHub Actions workflow needs. Tokens: ES256 JWT,
 * aud "appstoreconnect-v1", at most 20 minutes.
 */

export const ASC_API = "https://api.appstoreconnect.apple.com";

export type AscKey = { keyId: string; issuerId: string; privateKey: string };

export class AscError extends Error {
  constructor(
    readonly code: "invalid-credentials" | "unreachable",
    message: string,
  ) {
    super(message);
    this.name = "AscError";
  }
}

export function parseAscKey(input: { keyId: string; issuerId: string; privateKey: string }): AscKey {
  const keyId = input.keyId.trim();
  const issuerId = input.issuerId.trim().toLowerCase();
  const privateKey = input.privateKey.trim();
  if (!/^[A-Z0-9]{10}$/.test(keyId)) throw new AscError("invalid-credentials", "The key id is 10 letters and digits, like 2X9R4HXF34.");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(issuerId)) {
    throw new AscError("invalid-credentials", "The issuer id looks like 57246542-96fe-1a63-e053-0824d011072a.");
  }
  if (!privateKey.includes("BEGIN PRIVATE KEY")) throw new AscError("invalid-credentials", "Paste the whole .p8 file, including the BEGIN and END lines.");
  try {
    const key = createPrivateKey(privateKey);
    if (key.asymmetricKeyType !== "ec") throw new Error("not ec");
  } catch {
    throw new AscError("invalid-credentials", "That .p8 file isn't an App Store Connect key.");
  }
  return { keyId, issuerId, privateKey: `${privateKey}\n` };
}

const b64url = (input: Buffer | string) => Buffer.from(input).toString("base64url");

export function ascToken(key: AscKey, now = Math.floor(Date.now() / 1000), lifetime = 300): string {
  const header = b64url(JSON.stringify({ alg: "ES256", kid: key.keyId, typ: "JWT" }));
  const payload = b64url(JSON.stringify({ iss: key.issuerId, iat: now, exp: now + Math.min(lifetime, 1200), aud: "appstoreconnect-v1" }));
  const signature = sign("sha256", Buffer.from(`${header}.${payload}`), { key: key.privateKey, dsaEncoding: "ieee-p1363" });
  return `${header}.${payload}.${b64url(signature)}`;
}

/** Dry run: lists one app. 200 = the key works; 401/403 = it doesn't. Never changes anything. */
export async function validateAscKey(key: AscKey, fetchImpl: typeof fetch = fetch): Promise<{ ok: true; apps: number } | { ok: false; error: AscError }> {
  let res: Response;
  try {
    res = await fetchImpl(`${ASC_API}/v1/apps?limit=1`, { headers: { authorization: `Bearer ${ascToken(key)}` }, signal: AbortSignal.timeout(20_000) });
  } catch {
    return { ok: false, error: new AscError("unreachable", "Couldn't reach App Store Connect. Saved without checking.") };
  }
  if (res.status === 401 || res.status === 403) {
    return { ok: false, error: new AscError("invalid-credentials", "App Store Connect rejected this key. Check the key id, issuer id and that the key isn't revoked.") };
  }
  if (!res.ok) return { ok: false, error: new AscError("unreachable", `App Store Connect answered ${res.status}. Saved without checking.`) };
  const body = (await res.json().catch(() => ({}))) as { meta?: { paging?: { total?: number } } };
  return { ok: true, apps: body.meta?.paging?.total ?? 0 };
}
