import type { Metadata } from "next";
import { and, eq, max } from "drizzle-orm";
import { ApiKeysSettings, type ProviderRow } from "@/components/settings/api-keys-settings";
import { PROVIDERS } from "@/lib/ai/models";
import { db } from "@/lib/db";
import { runUsage } from "@/lib/db/schema";
import { platformKey } from "@/lib/server/ai/access";
import { listCustomModels } from "@/lib/server/ai/custom-models";
import { listProviderKeys } from "@/lib/server/keys";
import { ensureUser } from "@/lib/server/users";

export const metadata: Metadata = { title: "API keys" };

async function lastUsedByProvider(userId: string) {
  try {
    const rows = await db()
      .select({ provider: runUsage.provider, at: max(runUsage.createdAt) })
      .from(runUsage)
      .where(and(eq(runUsage.userId, userId), eq(runUsage.paidWith, "byok")))
      .groupBy(runUsage.provider);
    return new Map(rows.map((r) => [r.provider, r.at ? new Date(r.at).toISOString() : null]));
  } catch {
    return new Map<string, string | null>();
  }
}

export default async function ApiKeysPage() {
  const user = await ensureUser();
  const [keyList, custom, lastUsed] = await Promise.all([
    listProviderKeys(user.id),
    listCustomModels(user.id),
    lastUsedByProvider(user.id),
  ]);
  const keys = new Map(keyList.map((k) => [k.provider, k]));
  const rows: ProviderRow[] = PROVIDERS.map((provider) => ({
    provider,
    key: keys.get(provider) ?? null,
    platform: !!platformKey(provider),
    lastUsedAt: lastUsed.get(provider) ?? null,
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
