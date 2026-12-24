import "server-only";

import type { ProviderId } from "./models";

export type VerifyResult =
  | { ok: true }
  | { ok: false; reason: "invalid" }
  | { ok: false; reason: "unreachable" };

type Probe = { url: string; headers: (key: string) => Record<string, string> };

const PROBES: Record<ProviderId, Probe> = {
  anthropic: {
    url: "https://api.anthropic.com/v1/models?limit=1",
    headers: (key) => ({ "x-api-key": key, "anthropic-version": "2023-06-01" }),
  },
  openai: {
    url: "https://api.openai.com/v1/models",
    headers: (key) => ({ authorization: `Bearer ${key}` }),
  },
  openrouter: {
    url: "https://openrouter.ai/api/v1/key",
    headers: (key) => ({ authorization: `Bearer ${key}` }),
  },
  fal: {
    url: "https://api.fal.ai/v1/models?limit=1",
    headers: (key) => ({ authorization: `Key ${key}` }),
  },
};

export const VERIFY_TIMEOUT_MS = 10_000;

export async function verifyProviderKey(
  provider: ProviderId,
  key: string,
  fetchImpl: typeof fetch = fetch,
): Promise<VerifyResult> {
  const probe = PROBES[provider];
  let status: number;
  try {
    const response = await fetchImpl(probe.url, {
      method: "GET",
      headers: { accept: "application/json", ...probe.headers(key) },
      signal: AbortSignal.timeout(VERIFY_TIMEOUT_MS),
      cache: "no-store",
      redirect: "error",
    });
    status = response.status;
    await response.body?.cancel().catch(() => {});
  } catch {
    return { ok: false, reason: "unreachable" };
  }
  if (status >= 200 && status < 300) return { ok: true };
  if (status === 401 || status === 403) return { ok: false, reason: "invalid" };
  return { ok: false, reason: "unreachable" };
}

export function probeUrl(provider: ProviderId): string {
  return PROBES[provider].url;
}
