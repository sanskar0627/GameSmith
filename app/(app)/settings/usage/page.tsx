import type { Metadata } from "next";
import { and, eq, gte, sql } from "drizzle-orm";
import { UsageSettings, type RecentRun } from "@/components/settings/usage-settings";
import { db } from "@/lib/db";
import { games, runUsage } from "@/lib/db/schema";
import { getUsageReport, USAGE_RANGES, type UsageRange, type UsageReport } from "@/lib/server/billing/usage";
import { listProviderKeys } from "@/lib/server/keys";
import { ensureUser } from "@/lib/server/users";

export const metadata: Metadata = { title: "Usage" };

async function recentRuns(userId: string, since: string, report: UsageReport): Promise<RecentRun[]> {
  try {
    const key = sql<string>`coalesce(${runUsage.runId}::text, ${runUsage.id}::text)`;
    const tokens = sql`${runUsage.inputTokens} + ${runUsage.outputTokens}`;
    const rows = await db()
      .select({
        id: key,
        gameId: runUsage.gameId,
        title: games.title,
        at: sql<string>`max(${runUsage.createdAt})`,
        modelId: sql<string>`(array_agg(${runUsage.modelId} order by ${tokens} desc))[1]`,
        models: sql<number>`count(*)::int`,
        paidWith: sql<string>`(array_agg(${runUsage.paidWith}::text))[1]`,
        outcome: sql<string>`(array_agg(${runUsage.outcome}::text order by ${tokens} desc))[1]`,
        tokens: sql<number>`coalesce(sum(${tokens}), 0)::float8`,
        byokCostMicroUsd: sql<number>`coalesce(sum(case when ${runUsage.paidWith} = 'byok' then coalesce(${runUsage.reportedCostMicroUsd}, ${runUsage.costMicroUsd}) else 0 end), 0)::float8`,
        sparks: sql<number>`coalesce(sum(${runUsage.sparksCharged}), 0)::float8`,
      })
      .from(runUsage)
      .leftJoin(games, eq(games.id, runUsage.gameId))
      .where(and(eq(runUsage.userId, userId), gte(runUsage.createdAt, new Date(since))))
      .groupBy(key, runUsage.gameId, games.title)
      .orderBy(sql`max(${runUsage.createdAt}) desc`)
      .limit(12);
    const labels = new Map(report.byModel.map((m) => [m.modelId, m.label]));
    return rows.map((r) => ({
      id: r.id,
      gameId: r.gameId,
      title: r.title ?? (r.gameId ? "Untitled game" : "Deleted game"),
      at: new Date(r.at).toISOString(),
      model: labels.get(r.modelId) ?? r.modelId,
      extraModels: Math.max(0, r.models - 1),
      paidWith: r.paidWith === "byok" ? "byok" : "sparks",
      outcome: r.outcome === "failed" ? "failed" : r.outcome === "canceled" ? "canceled" : "ok",
      tokens: Math.round(r.tokens),
      byokCostMicroUsd: Math.round(r.byokCostMicroUsd),
      sparks: Math.round(r.sparks),
    }));
  } catch {
    return [];
  }
}

export default async function UsagePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await ensureUser();
  const raw = Number((await searchParams).days);
  const days: UsageRange = (USAGE_RANGES as readonly number[]).includes(raw) ? (raw as UsageRange) : 30;
  const [report, keys] = await Promise.all([getUsageReport(user.id, days), listProviderKeys(user.id)]);
  const recent = await recentRuns(user.id, report.since, report);
  return <UsageSettings report={report} hasKeys={keys.some((k) => k.enabled)} recent={recent} />;
}
