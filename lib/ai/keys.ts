import type { ProviderId } from "./models";

export type ProviderKeySummary = {
  provider: ProviderId;
  last4: string;
  status: "valid" | "invalid" | "unverified";
  verifiedAt: string | null;
  enabled: boolean;
  needsReentry: boolean;
  updatedAt: string;
};

export function isUsableKey(key: ProviderKeySummary | undefined): boolean {
  return !!key && key.enabled && key.status !== "invalid" && !key.needsReentry;
}

export const KEY_MIN_LENGTH = 16;
export const KEY_MAX_LENGTH = 512;
