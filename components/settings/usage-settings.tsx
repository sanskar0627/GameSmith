"use client";

import { useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { ArrowUpRight } from "lucide-react";
import { Spark } from "@/components/brand/spark";
import { Button } from "@/components/ui/button";
import { formatUsd } from "@/lib/ai/cost";
import { timeAgo } from "@/lib/format";
import type { UsageRange, UsageReport } from "@/lib/server/billing/usage";
import { cn } from "@/lib/utils";
import { onRadioGroupKeyDown, radioTabIndex } from "@/lib/radio-keys";
import { SectionHeading, SettingsIntro, StatusChip } from "./settings-ui";
import { compact, fmt, type Metric } from "./usage-format";

const DailyChart = dynamic(() => import("./usage-chart").then((m) => m.DailyChart), {
  ssr: false,
  loading: () => <div className="h-56 w-full" aria-hidden />,
});

const RANGES: UsageRange[] = [7, 30, 90];

const METRICS: { id: Metric; label: string }[] = [
  { id: "byok", label: "Your keys" },
  { id: "sparks", label: "Sparks" },
  { id: "tokens", label: "Tokens" },
  { id: "runs", label: "Runs" },
];

export type RecentRun = {
  id: string;
  gameId: string | null;
  title: string;
  at: string;
  model: string;
  extraModels: number;
  paidWith: "byok" | "sparks";
  outcome: "ok" | "failed" | "canceled";
  tokens: number;
  byokCostMicroUsd: number;
  sparks: number;
};

const plural = (n: number, word: string) => `${fmt(n)} ${n === 1 ? word : `${word}s`}`;

export function UsageSettings({
  report,
  hasKeys,
  recent = [],
}: {
  report: UsageReport;
  hasKeys: boolean;
  recent?: RecentRun[];
}) {
  const t = report.totals;
  const [metric, setMetric] = useState<Metric>(t.byokRuns > 0 || (hasKeys && t.sparksRuns === 0) ? "byok" : "sparks");
  const cacheShare = t.inputTokens > 0 ? Math.round((t.cacheReadTokens / t.inputTokens) * 100) : 0;
  const tokens = t.inputTokens + t.outputTokens;
  const empty = t.runs === 0 && tokens === 0 && t.sparks === 0;

  return (
    <div className="flex flex-col gap-10">
      <SettingsIntro
        eyebrow={`Last ${report.days} days`}
        title="Usage"
        description="What Smith used to build your games: runs, tokens, the cost on your own keys, and sparks."
        aside={<RangePicker days={report.days} />}
      >
        <dl className="grid grid-cols-2 @3xl:grid-cols-4 [&>div]:border-hairline [&>div:nth-child(odd)]:border-r [&>div:nth-child(-n+2)]:border-b @3xl:[&>div]:border-r @3xl:[&>div]:border-b-0 @3xl:[&>div:last-child]:border-r-0">
          <Tile
            label="Spend on your keys"
            value={formatUsd(t.byokCostMicroUsd)}
            hint={`${plural(t.byokRuns, "run")} at list price`}
            accent
          />
          <Tile
            label="Sparks used"
            value={fmt(t.sparks)}
            hint={`${plural(t.sparksRuns, "run")}, ${formatUsd(t.sparksCostMicroUsd)} of model time`}
            icon
          />
          <Tile
            label="Runs"
            value={fmt(t.runs)}
            hint={t.failedRuns > 0 ? `${plural(t.failedRuns, "failed run")}, not charged` : "All finished cleanly"}
          />
          <Tile
            label="Tokens"
            value={compact(tokens)}
            hint={`${compact(t.inputTokens)} in, ${compact(t.outputTokens)} out, ${cacheShare}% cached`}
          />
        </dl>
      </SettingsIntro>

      {empty ? (
        <EmptyUsage days={report.days} />
      ) : (
        <>
          <section className="rounded-xl border border-border bg-card">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline px-5 py-3.5">
              <h2 className="text-sm font-medium">By day</h2>
              <div
                role="radiogroup"
                aria-label="Chart metric"
                onKeyDown={onRadioGroupKeyDown}
                className="flex gap-0.5 rounded-md bg-muted p-0.5"
              >
                {METRICS.map((m, i) => (
                  <button
                    key={m.id}
                    type="button"
                    role="radio"
                    aria-checked={metric === m.id}
                    tabIndex={radioTabIndex(metric === m.id, i, METRICS.some((x) => x.id === metric))}
                    onClick={() => setMetric(m.id)}
                    className={cn(
                      "flex items-center gap-1.5 rounded-[5px] px-2.5 py-1 text-caption font-medium transition-colors",
                      metric === m.id
                        ? "bg-card text-foreground shadow-[0_0_0_1px_var(--border)]"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <span aria-hidden className={cn("size-1.5 rounded-[1px]", m.id === "byok" ? "bg-ember" : "bg-foreground")} />
                    {m.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="px-3 pt-5 pb-3 sm:px-5">
              <DailyChart report={report} metric={metric} />
            </div>
          </section>

          <div className="grid grid-cols-1 gap-10 @4xl:grid-cols-2 @4xl:gap-6">
            <section>
              <SectionHeading title="By model" description="Share of tokens in this range." />
              <Breakdown
                label="Usage by model"
                rows={report.byModel.map((m) => ({
                  key: `${m.provider}:${m.modelId}`,
                  name: m.label,
                  sub: `${plural(m.runs, "run")} · ${compact(m.inputTokens)} in / ${compact(m.outputTokens)} out`,
                  weight: m.inputTokens + m.outputTokens,
                  value: money(m.byokCostMicroUsd, m.sparks),
                }))}
              />
            </section>
            <section>
              <SectionHeading title="By game" description="Where the work went." />
              <Breakdown
                label="Usage by game"
                rows={report.byGame.map((g) => ({
                  key: g.gameId ?? "deleted",
                  name: g.title,
                  href: g.gameId ? `/g/${g.gameId}` : undefined,
                  sub: plural(g.runs, "run"),
                  weight: g.byokCostMicroUsd + g.sparks * 500,
                  value: money(g.byokCostMicroUsd, g.sparks),
                }))}
              />
            </section>
          </div>

          <section>
            <SectionHeading title="Recent runs" description="The latest work Smith did in this range." />
            <RecentRuns runs={recent} />
          </section>
        </>
      )}

      <p className="max-w-xl text-caption text-muted-foreground">
        Costs on your keys are estimates at each provider&rsquo;s list price (OpenRouter&rsquo;s own figure when it sends
        one). Your provider&rsquo;s invoice is the final word. Failed runs never cost sparks.
      </p>
    </div>
  );
}

function money(byok: number, sparks: number) {
  return [byok > 0 ? formatUsd(byok) : null, sparks > 0 ? `${fmt(sparks)} sparks` : null].filter(Boolean).join(" · ") || "–";
}

function RangePicker({ days }: { days: number }) {
  return (
    <nav aria-label="Time range" className="flex gap-0.5 rounded-md border border-border bg-background p-0.5">
      {RANGES.map((d) => (
        <Link
          key={d}
          href={`/settings/usage?days=${d}`}
          aria-current={days === d ? "page" : undefined}
          scroll={false}
          className={cn(
            "rounded-[5px] px-3 py-1 text-caption font-medium tabular-nums transition-colors",
            days === d ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {d} days
        </Link>
      ))}
    </nav>
  );
}

function Tile({ label, value, hint, accent, icon }: { label: string; value: string; hint: string; accent?: boolean; icon?: boolean }) {
  return (
    <div className="min-w-0 px-5 py-4 sm:px-6">
      <dt className="flex items-center gap-1.5 text-caption text-muted-foreground">
        {accent && <span aria-hidden className="size-1.5 rounded-[1px] bg-ember" />}
        {icon && <Spark size={7} className="text-foreground" />}
        {label}
      </dt>
      <dd className="mt-1.5 truncate font-display text-display-sm tabular-nums">{value}</dd>
      <dd className="mt-0.5 truncate text-caption text-muted-foreground">{hint}</dd>
    </div>
  );
}

type BreakdownRow = { key: string; name: string; href?: string; sub: string; weight: number; value: string };

function Breakdown({ rows, label }: { rows: BreakdownRow[]; label: string }) {
  if (rows.length === 0) {
    return <p className="rounded-xl border border-border bg-card px-5 py-8 text-center text-ui text-muted-foreground">Nothing yet.</p>;
  }
  const total = rows.reduce((s, r) => s + r.weight, 0) || 1;
  const max = Math.max(...rows.map((r) => r.weight), 1);
  return (
    <ul aria-label={label} className="flex flex-col divide-y divide-hairline rounded-xl border border-border bg-card">
      {rows.map((r) => {
        const share = Math.round((r.weight / total) * 100);
        return (
          <li key={r.key} className="px-4 py-3 sm:px-5">
            <div className="flex items-baseline justify-between gap-3 text-ui">
              {r.href ? (
                <Link href={r.href} className="group/row inline-flex min-w-0 items-center gap-1 truncate font-medium hover:underline">
                  <span className="truncate">{r.name}</span>
                  <ArrowUpRight className="size-3 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover/row:opacity-100" />
                </Link>
              ) : (
                <span className="truncate font-medium">{r.name}</span>
              )}
              <span className="shrink-0 font-mono text-caption tabular-nums">{r.value}</span>
            </div>
            <div className="mt-2 flex items-center gap-3">
              <span className="h-1 flex-1 overflow-hidden rounded-[1px] bg-muted">
                <span className="block h-full rounded-[1px] bg-foreground/70" style={{ width: `${Math.max(2, (r.weight / max) * 100)}%` }} />
              </span>
              <span className="w-9 shrink-0 text-right text-caption text-muted-foreground tabular-nums">{share}%</span>
            </div>
            <p className="mt-1 truncate text-caption text-muted-foreground">{r.sub}</p>
          </li>
        );
      })}
    </ul>
  );
}

function RecentRuns({ runs }: { runs: RecentRun[] }) {
  if (runs.length === 0) {
    return <p className="rounded-xl border border-border bg-card px-5 py-8 text-center text-ui text-muted-foreground">No runs in this range.</p>;
  }
  return (
    <div
      tabIndex={0}
      role="region"
      aria-label="Recent runs"
      className="overflow-x-auto rounded-xl border border-border bg-card outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
    >
      <table className="w-full min-w-[40rem] text-ui">
        <thead>
          <tr className="border-b border-hairline bg-muted/40 text-left text-caption text-muted-foreground">
            <th scope="col" className="px-5 py-2.5 font-medium">Game</th>
            <th scope="col" className="px-3 py-2.5 font-medium">Model</th>
            <th scope="col" className="px-3 py-2.5 font-medium">Paid with</th>
            <th scope="col" className="px-3 py-2.5 text-right font-medium">Tokens</th>
            <th scope="col" className="px-3 py-2.5 text-right font-medium">Cost</th>
            <th scope="col" className="px-5 py-2.5 text-right font-medium">When</th>
          </tr>
        </thead>
        <tbody className="tabular-nums">
          {runs.map((r) => (
            <tr key={r.id} className="border-b border-hairline transition-colors last:border-0 hover:bg-muted/30">
              <th scope="row" className="max-w-[14rem] px-5 py-3 text-left font-normal">
                <span className="flex min-w-0 items-center gap-2">
                  {r.gameId ? (
                    <Link href={`/g/${r.gameId}`} className="truncate font-medium hover:underline">
                      {r.title}
                    </Link>
                  ) : (
                    <span className="truncate text-muted-foreground">{r.title}</span>
                  )}
                  {r.outcome !== "ok" && (
                    <StatusChip tone={r.outcome === "failed" ? "bad" : "idle"}>
                      {r.outcome === "failed" ? "Failed" : "Stopped"}
                    </StatusChip>
                  )}
                </span>
              </th>
              <td className="max-w-[12rem] truncate px-3 py-3 text-muted-foreground">
                {r.model}
                {r.extraModels > 0 && <span className="ml-1 text-caption">+{r.extraModels}</span>}
              </td>
              <td className="px-3 py-3">
                <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                  <span aria-hidden className={cn("size-1.5 rounded-[1px]", r.paidWith === "byok" ? "bg-ember" : "bg-foreground")} />
                  {r.paidWith === "byok" ? "Your key" : "Sparks"}
                </span>
              </td>
              <td className="px-3 py-3 text-right font-mono text-caption">{compact(r.tokens)}</td>
              <td className="px-3 py-3 text-right font-mono text-caption">
                {r.paidWith === "byok" ? formatUsd(r.byokCostMicroUsd) : r.sparks > 0 ? `${fmt(r.sparks)} sp` : "–"}
              </td>
              <td className="px-5 py-3 text-right text-caption whitespace-nowrap text-muted-foreground" suppressHydrationWarning>
                {timeAgo(r.at)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function EmptyUsage({ days }: { days: number }) {
  return (
    <section className="relative isolate overflow-hidden rounded-xl border border-dashed border-border px-6 py-14 text-center">
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 bg-dots-fade text-foreground [--dots-gap:16px]" />
      <Spark size={21} className="mx-auto text-ember" />
      <h2 className="mt-4 font-display text-display-sm">Nothing forged yet</h2>
      <p className="mx-auto mt-1.5 max-w-sm text-ui text-muted-foreground">
        No runs in the last {days} days. Usage shows up here as soon as Smith works on a game.
      </p>
      <Button className="mt-5" size="sm" nativeButton={false} render={<Link href="/new" />}>
        Start a game
      </Button>
    </section>
  );
}
