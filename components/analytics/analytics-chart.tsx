"use client";

import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { compact, fmt } from "@/components/settings/usage-format";
import type { AnalyticsReport } from "@/lib/server/play/analytics";

export type AnalyticsMetric = "plays" | "players";

export const ANALYTICS_SERIES = {
  plays: { label: "Plays", color: "var(--ember)" },
  players: { label: "Players", color: "var(--foreground)" },
};

const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

export function PlaysChart({ byDay, metric }: { byDay: AnalyticsReport["byDay"]; metric: AnalyticsMetric }) {
  return (
    <ChartContainer config={ANALYTICS_SERIES} className="mt-4 aspect-auto h-52 w-full">
      <BarChart data={byDay} margin={{ left: 0, right: 0, top: 4, bottom: 0 }} accessibilityLayer title={metric === "plays" ? "Plays by day" : "Players by day"}>
        <CartesianGrid vertical={false} strokeDasharray="2 4" />
        <XAxis dataKey="date" tickLine={false} axisLine={false} tickMargin={8} minTickGap={24} tickFormatter={day} />
        <YAxis width={36} tickLine={false} axisLine={false} allowDecimals={false} tickFormatter={(v: number) => compact(v)} />
        <ChartTooltip
          cursor={false}
          content={
            <ChartTooltipContent
              labelFormatter={(_, payload) => day(String(payload?.[0]?.payload?.date ?? ""))}
              formatter={(value, name) => (
                <span className="flex w-full justify-between gap-4">
                  <span className="text-muted-foreground">{ANALYTICS_SERIES[name as AnalyticsMetric]?.label ?? name}</span>
                  <span className="font-mono tabular-nums">{fmt(Number(value))}</span>
                </span>
              )}
            />
          }
        />
        <Bar dataKey={metric} fill={`var(--color-${metric})`} radius={[1, 1, 0, 0]} maxBarSize={28} />
      </BarChart>
    </ChartContainer>
  );
}
