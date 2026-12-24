import type { Metadata } from "next";
import { UsageSettings } from "@/components/settings/usage-settings";
import { getUsageReport, USAGE_RANGES, type UsageRange } from "@/lib/server/billing/usage";
import { listProviderKeys } from "@/lib/server/keys";
import { ensureUser } from "@/lib/server/users";

export const metadata: Metadata = { title: "Usage" };

export default async function UsagePage({ searchParams }: PageProps<"/settings/usage">) {
  const user = await ensureUser();
  const raw = Number((await searchParams).days);
  const days: UsageRange = (USAGE_RANGES as readonly number[]).includes(raw) ? (raw as UsageRange) : 30;
  const [report, keys] = await Promise.all([getUsageReport(user.id, days), listProviderKeys(user.id)]);
  return <UsageSettings report={report} hasKeys={keys.some((k) => k.enabled)} />;
}
