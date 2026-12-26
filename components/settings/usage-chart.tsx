"use client";

import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { formatUsd } from "@/lib/ai/cost";
import type { UsageReport } from "@/lib/server/billing/usage";
import { CONFIG, compact, fmt, type Metric } from "./usage-format";

export function DailyChart({ report, metric }: { report: UsageReport; metric: Metric }) {
  const data = report.byDay.map((d) => ({
    date: d.date,
    byok: d.byokCostMicroUsd / 1_000_000,
    sparks: d.sparks,
    runs: d.runs,
    tokens: d.tokens,
  }));
  const day = (iso: string) =>
    new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  return (
    <ChartContainer config={CONFIG} className="aspect-auto h-56 w-full">
      <BarChart data={data} margin={{ left: 0, right: 0, top: 4, bottom: 0 }} accessibilityLayer title={`${CONFIG[metric].label} by day`}>
        <CartesianGrid vertical={false} strokeDasharray="2 4" />
        <XAxis
          dataKey="date"
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          minTickGap={24}
          tickFormatter={day}
          tick={{ fontSize: 11 }}
        />
        <YAxis
          width={44}
          tickLine={false}
          axisLine={false}
          allowDecimals={metric === "byok"}
          tick={{ fontSize: 11 }}
          tickFormatter={(v: number) =>
            metric === "byok" ? `$${v === 0 ? "0" : v < 0.1 ? v.toFixed(3) : v < 10 ? v.toFixed(2) : v.toFixed(0)}` : compact(v)
          }
        />
        <ChartTooltip
          cursor={{ fill: "var(--muted)", opacity: 0.6 }}
          content={
            <ChartTooltipContent
              labelFormatter={(_, payload) => day(String(payload?.[0]?.payload?.date ?? ""))}
              formatter={(value, name) => (
                <span className="flex w-full justify-between gap-4">
                  <span className="text-muted-foreground">{CONFIG[name as Metric]?.label ?? name}</span>
                  <span className="font-mono tabular-nums">
                    {name === "byok" ? formatUsd(Math.round(Number(value) * 1_000_000)) : fmt(Number(value))}
                  </span>
                </span>
              )}
            />
          }
        />
        <Bar dataKey={metric} fill={`var(--color-${metric})`} radius={[2, 2, 0, 0]} maxBarSize={24} />
      </BarChart>
    </ChartContainer>
  );
}

