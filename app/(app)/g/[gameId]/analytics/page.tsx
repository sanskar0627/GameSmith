import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AnalyticsDashboard } from "@/components/analytics/analytics-dashboard";
import { GameNotFoundError } from "@/lib/server/games/access";
import { ANALYTICS_RANGES, analyticsReport, type AnalyticsRange } from "@/lib/server/play/analytics";
import { ensureUser } from "@/lib/server/users";

type Props = {
  params: Promise<{ gameId: string }>;
  searchParams: Promise<{ days?: string }>;
};

export const metadata: Metadata = { title: "Players" };

export default async function AnalyticsPage({ params, searchParams }: Props) {
  const { gameId } = await params;
  const { days } = await searchParams;
  const range = (ANALYTICS_RANGES as readonly number[]).includes(Number(days)) ? (Number(days) as AnalyticsRange) : 30;
  const user = await ensureUser();
  const report = await analyticsReport(user.id, gameId, range).catch((error: unknown) => {
    if (error instanceof GameNotFoundError) notFound();
    throw error;
  });
  return <AnalyticsDashboard report={report} />;
}
