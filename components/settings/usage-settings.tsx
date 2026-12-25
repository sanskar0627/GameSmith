"use client";

import { useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { formatUsd } from "@/lib/ai/cost";
import type { UsageRange, UsageReport } from "@/lib/server/billing/usage";
import { cn } from "@/lib/utils";
import { onRadioGroupKeyDown, radioTabIndex } from "@/lib/radio-keys";
import { SettingsSection } from "./settings-nav";

import { compact, fmt, type Metric } from "./usage-format";

const DailyChart = dynamic(() => import("./usage-chart").then((m) => m.DailyChart), {
  ssr: false,
  loading: () => <div className="mt-4 h-52 w-full" aria-hidden />,
});

const RANGES: UsageRange[] = [7, 30, 90];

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
          <span className="label-meta text-muted-foreground">Last {report.days} days</span>
          <nav aria-label="Time range" className="flex gap-1 rounded-md border border-border p-0.5">
            {RANGES.map((days) => (
              <Link
                key={days}
                href={`/settings/usage?days=${days}`}
                aria-current={report.days === days ? "page" : undefined}
                scroll={false}
                className={cn(
                  "rounded-md px-2 py-0.5 text-caption font-medium transition-colors",
                  report.days === days ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {days}d
              </Link>
            ))}
          </nav>
        </div>

        <dl className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          <Tile
            label="On your keys"
            value={formatUsd(t.byokCostMicroUsd)}
            hint={`${fmt(t.byokRuns)} ${t.byokRuns === 1 ? "run" : "runs"}, estimated at list price`}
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
            <span className="label-meta text-muted-foreground">By day</span>
            <div role="radiogroup" aria-label="Chart metric" onKeyDown={onRadioGroupKeyDown} className="flex gap-3 text-ui">
              {(["byok", "sparks"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={metric === m}
                  tabIndex={radioTabIndex(metric === m, 0, true)}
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
            <p className="py-12 text-center text-ui text-muted-foreground">
              No runs in this range yet. Usage shows up here after Smith works on a game.
            </p>
          ) : (
            <DailyChart report={report} metric={metric} />
          )}
        </div>
      </SettingsSection>

      <SettingsSection title="By model" description="Tokens and cost per model in this range.">
        {report.byModel.length === 0 ? (
          <p className="text-ui text-muted-foreground">Nothing yet.</p>
        ) : (
          <div tabIndex={0} role="region" aria-label="Usage by model" className="overflow-x-auto rounded-xl border border-border bg-card outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
            <table className="w-full min-w-[34rem] text-ui">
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
          <p className="text-ui text-muted-foreground">Nothing yet.</p>
        ) : (
          <ByGame rows={report.byGame} />
        )}
        <p className="mt-6 max-w-lg text-caption text-muted-foreground">
          Costs on your keys are estimates at each provider&rsquo;s list price (OpenRouter&rsquo;s own figure when it
          sends one). Your provider&rsquo;s invoice is the final word.
        </p>
      </SettingsSection>
    </>
  );
}

function Tile({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <dt className="label-meta text-muted-foreground">{label}</dt>
      <dd className={cn("mt-2 font-pixel text-3xl tabular-nums")}>{value}</dd>
      <dd className="mt-1 text-caption text-muted-foreground">{hint}</dd>
    </div>
  );
}

function ByGame({ rows }: { rows: UsageReport["byGame"] }) {
  const value = (r: UsageReport["byGame"][number]) => r.byokCostMicroUsd + r.sparks * 500;
  const max = Math.max(...rows.map(value), 1);
  return (
    <ul className="flex flex-col gap-2.5">
      {rows.map((g) => (
        <li key={g.gameId ?? "deleted"} className="grid grid-cols-[minmax(0,10rem)_1fr_auto] items-center gap-3 text-ui">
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
          <span className="text-caption text-muted-foreground tabular-nums">
            {[g.byokCostMicroUsd > 0 ? formatUsd(g.byokCostMicroUsd) : null, g.sparks > 0 ? `${fmt(g.sparks)} sparks` : null]
              .filter(Boolean)
              .join(" · ") || "–"}
          </span>
        </li>
      ))}
    </ul>
  );
}
