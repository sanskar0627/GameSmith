import type { Metadata } from "next";
import { Suspense } from "react";
import { BillingSettings, type RunCosts } from "@/components/settings/billing-settings";
import { DEFAULT_RUN_PROFILES, estimateRuns, type RunProfiles } from "@/lib/ai/cost";
import { modelOrDefault } from "@/lib/ai/models";
import { PACKS, PLANS, sparksForCost } from "@/lib/billing/pricing";
import { getUsageSummary, listPayments } from "@/lib/server/billing/summary";
import { typicalRunProfiles } from "@/lib/server/billing/usage";
import { ensureUser } from "@/lib/server/users";

export const metadata: Metadata = { title: "Plans & billing" };

const typical = (low: number, high: number) => Math.max(1, Math.round(Math.sqrt(Math.max(1, low) * Math.max(1, high))));

async function runCosts(): Promise<RunCosts> {
  const spec = modelOrDefault(undefined);
  const profiles: RunProfiles = await typicalRunProfiles().catch(() => DEFAULT_RUN_PROFILES);
  const estimate = estimateRuns(spec, profiles, sparksForCost);
  return {
    model: spec.label,
    build: typical(estimate.firstBuild.lowSparks, estimate.firstBuild.highSparks),
    edit: typical(estimate.edit.lowSparks, estimate.edit.highSparks),
  };
}

export default async function BillingPage() {
  const user = await ensureUser();
  const [usage, payments, costs] = await Promise.all([getUsageSummary(user.id), listPayments(user.id), runCosts()]);
  return (
    <Suspense>
      <BillingSettings usage={usage} plans={PLANS} packs={PACKS} payments={payments} costs={costs} />
    </Suspense>
  );
}
