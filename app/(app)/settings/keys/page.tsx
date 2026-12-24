import type { Metadata } from "next";
import { ApiKeysSettings, type ProviderRow } from "@/components/settings/api-keys-settings";
import { PROVIDERS } from "@/lib/ai/models";
import { platformKey } from "@/lib/server/ai/access";
import { listCustomModels } from "@/lib/server/ai/custom-models";
import { listProviderKeys } from "@/lib/server/keys";
import { ensureUser } from "@/lib/server/users";

export const metadata: Metadata = { title: "API keys" };

export default async function ApiKeysPage() {
  const user = await ensureUser();
  const [keyList, custom] = await Promise.all([listProviderKeys(user.id), listCustomModels(user.id)]);
  const keys = new Map(keyList.map((k) => [k.provider, k]));
  // Only summaries and booleans cross to the browser, never key material.
  const rows: ProviderRow[] = PROVIDERS.map((provider) => ({
    provider,
    key: keys.get(provider) ?? null,
    platform: !!platformKey(provider),
  }));
  const customModels = custom.map((m) => ({
    apiId: m.apiId,
    label: m.label,
    contextWindow: m.contextWindow,
    inputPrice: m.pricing.input,
    outputPrice: m.pricing.output,
  }));
  return <ApiKeysSettings rows={rows} customModels={customModels} />;
}
