"use client";

import { useState } from "react";
import Link from "next/link";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { formatUsd } from "@/lib/ai/cost";
import type { UsageRange, UsageReport } from "@/lib/server/billing/usage";
import { cn } from "@/lib/utils";
import { SettingsSection } from "./settings-nav";

const fmt = (n: number) => n.toLocaleString("en-US");

function compact(n: number) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 10_000 ? 0 : 1)}K`;
  return String(n);
}

const RANGES: UsageRange[] = [7, 30, 90];

type Metric = "byok" | "sparks";

const CONFIG = {
  byok: { label: "Your keys", color: "var(--ember)" },
  sparks: { label: "Sparks", color: "var(--foreground)" },
} satisfies ChartConfig;

export function UsageSettings({ report, hasKeys }: { report: UsageReport; hasKeys: boolean }) {
  const t = report.totals;
  const [metric, setMetric] = useState<Metric>(t.byokRuns > 0 || (hasKeys && t.sparksRuns === 0) ? "byok" : "sparks");
  const cacheShare = t.inputTokens > 0 ? Math.round((t.cacheReadTokens / t.inputTokens) * 100) : 0;
  const empty = t.runs === 0;

  return (
    <>
      <SettingsSection
        title="Usage"
        description="What Smith used to build your games: tokens, the cost on your own keys, and sparks."
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <span className="label-pixel text-muted-foreground">Last {report.days} days</span>
          <nav aria-label="Time range" className="flex gap-1 rounded-md border border-border p-0.5">
            {RANGES.map((days) => (
              <Link
                key={days}
                href={`/settings/usage?days=${days}`}
                aria-current={report.days === days ? "page" : undefined}
                scroll={false}
                className={cn(
                  "rounded-sm px-2 py-0.5 font-pixel text-micro tracking-[0.08em] uppercase transition-colors",
                  report.days === days ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {days}d
              </Link>
            ))}
          </nav>
        </div>

        <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Tile
            label="On your keys"
            value={formatUsd(t.byokCostMicroUsd)}
            hint={`${fmt(t.byokRuns)} ${t.byokRuns === 1 ? "run" : "runs"}, estimated at list price`}
            accent
          />
          <Tile
            label="Sparks spent"
            value={fmt(t.sparks)}
            hint={`${fmt(t.sparksRuns)} ${t.sparksRuns === 1 ? "run" : "runs"}, ${formatUsd(t.sparksCostMicroUsd)} of model time`}
          />
          <Tile
            label="Tokens"
            value={compact(t.inputTokens + t.outputTokens)}
            hint={`${compact(t.inputTokens)} in, ${compact(t.outputTokens)} out`}
          />
          <Tile
            label="From cache"
            value={`${cacheShare}%`}
            hint={t.failedRuns > 0 ? `${fmt(t.failedRuns)} failed ${t.failedRuns === 1 ? "run" : "runs"}` : "of input tokens, billed cheaper"}
          />
        </dl>

        <div className="mt-6 rounded-xl border border-border bg-card p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="label-pixel text-muted-foreground">By day</span>
            <div role="radiogroup" aria-label="Chart metric" className="flex gap-3 text-[13px]">
              {(["byok", "sparks"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={metric === m}
                  onClick={() => setMetric(m)}
                  className={cn(
                    "flex items-center gap-1.5 transition-colors",
                    metric === m ? "text-foreground" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <span
                    aria-hidden
                    className={cn("size-2 rounded-[1px]", m === "byok" ? "bg-ember" : "bg-foreground", metric !== m && "opacity-40")}
                  />
                  {m === "byok" ? "Cost on your keys" : "Sparks"}
                </button>
              ))}
            </div>
          </div>
          {empty ? (
            <p className="py-12 text-center text-[13px] text-muted-foreground">
              No runs in this range yet. Usage shows up here after Smith works on a game.
            </p>
          ) : (
            <DailyChart report={report} metric={metric} />
          )}
        </div>
      </SettingsSection>

      <SettingsSection title="By model" description="Tokens and cost per model in this range.">
        {report.byModel.length === 0 ? (
          <p className="text-[13px] text-muted-foreground">Nothing yet.</p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-border bg-card">
            <table className="w-full min-w-[34rem] text-[13px]">
              <thead>
                <tr className="border-b border-hairline text-left text-muted-foreground">
                  <th scope="col" className="px-4 py-2.5 font-normal">Model</th>
                  <th scope="col" className="px-3 py-2.5 text-right font-normal">Runs</th>
                  <th scope="col" className="px-3 py-2.5 text-right font-normal">Tokens in / out</th>
                  <th scope="col" className="px-3 py-2.5 text-right font-normal">Your keys</th>
                  <th scope="col" className="px-4 py-2.5 text-right font-normal">Sparks</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {report.byModel.map((m) => (
                  <tr key={m.modelId} className="border-b border-hairline last:border-0">
                    <th scope="row" className="max-w-[14rem] truncate px-4 py-2.5 text-left font-normal">
                      {m.label}
                    </th>
                    <td className="px-3 py-2.5 text-right">{fmt(m.runs)}</td>
                    <td className="px-3 py-2.5 text-right text-muted-foreground">
                      {compact(m.inputTokens)} / {compact(m.outputTokens)}
                    </td>
                    <td className="px-3 py-2.5 text-right">{m.byokCostMicroUsd > 0 ? formatUsd(m.byokCostMicroUsd) : "–"}</td>
                    <td className="px-4 py-2.5 text-right">{m.sparks > 0 ? fmt(m.sparks) : "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SettingsSection>

      <SettingsSection title="By game" description="Where the work went.">
        {report.byGame.length === 0 ? (
          <p className="text-[13px] text-muted-foreground">Nothing yet.</p>
        ) : (
          <ByGame rows={report.byGame} />
        )}
        <p className="mt-6 max-w-lg text-[12px] text-muted-foreground">
          Costs on your keys are estimates at each provider&rsquo;s list price (OpenRouter&rsquo;s own figure when it
          sends one). Your provider&rsquo;s invoice is the final word.
        </p>
      </SettingsSection>
    </>
  );
}

function Tile({ label, value, hint, accent }: { label: string; value: string; hint: string; accent?: boolean }) {
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <dt className="label-pixel text-muted-foreground">{label}</dt>
      <dd className={cn("mt-2 font-pixel text-3xl tabular-nums", accent && "text-ember-text")}>{value}</dd>
      <dd className="mt-1 text-[12px] text-muted-foreground">{hint}</dd>
    </div>
  );
}

function DailyChart({ report, metric }: { report: UsageReport; metric: Metric }) {
  const data = report.byDay.map((d) => ({
    date: d.date,
    byok: d.byokCostMicroUsd / 1_000_000,
    sparks: d.sparks,
    runs: d.runs,
  }));
  const day = (iso: string) =>
    new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  return (
    <ChartContainer config={CONFIG} className="mt-4 aspect-auto h-52 w-full">
      <BarChart data={data} margin={{ left: 0, right: 0, top: 4, bottom: 0 }} accessibilityLayer>
        <CartesianGrid vertical={false} strokeDasharray="2 4" />
        <XAxis
          dataKey="date"
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          minTickGap={24}
          tickFormatter={day}
        />
        <YAxis
          width={44}
          tickLine={false}
          axisLine={false}
          allowDecimals={metric === "byok"}
          tickFormatter={(v: number) =>
            metric === "byok" ? `$${v === 0 ? "0" : v < 0.1 ? v.toFixed(3) : v < 10 ? v.toFixed(2) : v.toFixed(0)}` : compact(v)
          }
        />
        <ChartTooltip
          cursor={false}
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
        <Bar dataKey={metric} fill={`var(--color-${metric})`} radius={[1, 1, 0, 0]} maxBarSize={28} />
      </BarChart>
    </ChartContainer>
  );
}

function ByGame({ rows }: { rows: UsageReport["byGame"] }) {
  // Rank by an approximate dollar value so key spend and sparks share one bar scale.
  const value = (r: UsageReport["byGame"][number]) => r.byokCostMicroUsd + r.sparks * 500;
  const max = Math.max(...rows.map(value), 1);
  return (
    <ul className="flex flex-col gap-2.5">
      {rows.map((g) => (
        <li key={g.gameId ?? "deleted"} className="grid grid-cols-[minmax(0,10rem)_1fr_auto] items-center gap-3 text-[13px]">
          {g.gameId ? (
            <Link href={`/g/${g.gameId}`} className="truncate hover:underline">
              {g.title}
            </Link>
          ) : (
            <span className="truncate text-muted-foreground">{g.title}</span>
          )}
          <span className="h-1.5 overflow-hidden rounded-[1px] bg-muted">
            <span className="block h-full bg-ember/80" style={{ width: `${(value(g) / max) * 100}%` }} />
          </span>
          <span className="font-pixel text-[12px] text-muted-foreground tabular-nums">
            {[g.byokCostMicroUsd > 0 ? formatUsd(g.byokCostMicroUsd) : null, g.sparks > 0 ? `${fmt(g.sparks)} sparks` : null]
              .filter(Boolean)
              .join(" · ") || "–"}
          </span>
        </li>
      ))}
    </ul>
  );
}
