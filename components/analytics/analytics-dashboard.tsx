"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { ArrowLeft, Trophy } from "lucide-react";
import { PageHeader } from "@/components/app/page-header";
import { compact, fmt } from "@/components/settings/usage-format";
import { buttonVariants } from "@/components/ui/button";
import type { AnalyticsRange, AnalyticsReport } from "@/lib/server/play/analytics";
import { cn } from "@/lib/utils";
import { onRadioGroupKeyDown, radioTabIndex } from "@/lib/radio-keys";
import type { AnalyticsMetric } from "./analytics-chart";

const PlaysChart = dynamic(() => import("./analytics-chart").then((m) => m.PlaysChart), {
  ssr: false,
  loading: () => <div className="mt-4 h-52 w-full" aria-hidden />,
});

const RANGES: AnalyticsRange[] = [7, 30, 90];

const pct = (n: number | null) => (n === null ? "–" : `${Math.round(n * 100)}%`);

function duration(ms: number | null) {
  if (ms === null) return "–";
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m}m ${String(s % 60).padStart(2, "0")}s` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

function scoreText(score: number, unit: string) {
  const seconds = unit === "milliseconds" ? score / 1000 : unit === "seconds" ? score : null;
  if (seconds !== null) return seconds < 60 ? `${seconds.toFixed(seconds < 10 ? 2 : 1)}s` : duration(seconds * 1000);
  return fmt(Math.round(score * 100) / 100);
}

export function AnalyticsDashboard({ report }: { report: AnalyticsReport }) {
  const t = report.totals;
  const [metric, setMetric] = useState<AnalyticsMetric>("plays");
  const empty = t.plays === 0;
  return (
    <div className="flex min-h-dvh flex-col">
      <PageHeader
        eyebrow="Players"
        title={report.title}
        actions={
          <Link href={`/g/${report.gameId}`} className={buttonVariants({ variant: "ghost", size: "sm", className: "text-muted-foreground" })}>
            <ArrowLeft data-icon="inline-start" /> <span className="max-sm:sr-only">Back to workspace</span>
          </Link>
        }
      />
      <div className="mx-auto w-full max-w-5xl flex-1 px-4 pt-6 pb-24 sm:px-6">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="font-display text-display-sm">How people play it</h2>
            <p className="mt-1 max-w-xl text-ui text-muted-foreground">
              From the published game on the web and in the apps. Anonymous: no cookies, no names unless players pick one, no IP addresses kept.
            </p>
          </div>
          <nav aria-label="Time range" className="flex gap-1 rounded-md border border-border p-0.5">
            {RANGES.map((days) => (
              <Link
                key={days}
                href={`/g/${report.gameId}/analytics?days=${days}`}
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

        {!report.published && (
          <p className="mb-5 rounded-xl border border-border bg-card px-4 py-3 text-ui text-muted-foreground">
            Publish the game to start collecting stats. Previews don&rsquo;t count.
          </p>
        )}

        <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Tile label="Plays" value={compact(t.plays)} hint={`${fmt(t.newPlayers)} first-time ${t.newPlayers === 1 ? "player" : "players"}`} />
          <Tile label="Players" value={compact(t.players)} hint="unique devices" />
          <Tile label="Avg session" value={duration(t.avgSessionMs)} hint="from start to closing the game" />
          <Tile
            label="Came back"
            value={pct(t.d1)}
            hint={`next day${t.d1Cohort ? ` (of ${fmt(t.d1Cohort)})` : ""} · day 7: ${pct(t.d7)}${t.d7Cohort ? ` of ${fmt(t.d7Cohort)}` : ""}`}
          />
        </dl>

        <section className="mt-6 rounded-xl border border-border bg-card p-4" aria-labelledby="by-day">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 id="by-day" className="label-meta text-muted-foreground">By day</h3>
            <div role="radiogroup" aria-label="Chart metric" onKeyDown={onRadioGroupKeyDown} className="flex gap-3 text-ui">
              {(["plays", "players"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={metric === m}
                  tabIndex={radioTabIndex(metric === m, 0, true)}
                  onClick={() => setMetric(m)}
                  className={cn("flex items-center gap-1.5 transition-colors", metric === m ? "text-foreground" : "text-muted-foreground hover:text-foreground")}
                >
                  <span aria-hidden className={cn("size-2 rounded-[1px]", m === "plays" ? "bg-ember" : "bg-foreground", metric !== m && "opacity-40")} />
                  {m === "plays" ? "Plays" : "Players"}
                </button>
              ))}
            </div>
          </div>
          {empty ? (
            <div className="relative mt-4 grid h-52 place-items-center overflow-hidden rounded-lg">
              <div aria-hidden className="bg-dots-fade pointer-events-none absolute inset-0 text-muted-foreground/70 [--dots-gap:14px]" />
              <p className="relative max-w-xs text-center text-ui text-muted-foreground">No plays in this range yet. Share the game and they show up here.</p>
            </div>
          ) : (
            <PlaysChart byDay={report.byDay} metric={metric} />
          )}
        </section>

        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,20rem)]">
          <Levels levels={report.levels} />
          <div className="flex min-w-0 flex-col gap-6">
            <Boards boards={report.boards} />
            <Events events={report.events} />
          </div>
        </div>
      </div>
    </div>
  );
}

function Tile({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <dt className="label-meta text-muted-foreground">{label}</dt>
      <dd className={cn("mt-2 font-pixel text-2xl tabular-nums sm:text-3xl")}>{value}</dd>
      <dd className="mt-1 text-caption text-muted-foreground">{hint}</dd>
    </div>
  );
}

function Levels({ levels }: { levels: AnalyticsReport["levels"] }) {
  const max = Math.max(1, ...levels.map((l) => l.starts));
  const worst = levels.filter((l) => l.starts >= 5).sort((a, b) => b.quits / b.starts - a.quits / a.starts)[0];
  return (
    <section className="min-w-0 rounded-xl border border-border bg-card p-4" aria-labelledby="levels">
      <h3 id="levels" className="label-meta text-muted-foreground">Levels</h3>
      {levels.length === 0 ? (
        <p className="py-8 text-center text-ui text-muted-foreground">No level data yet. Smith adds level tracking when it builds levels.</p>
      ) : (
        <>
          {worst && worst.quits > 0 && (
            <p className="mt-3 rounded-md bg-ember-soft px-3 py-2 text-ui text-ember-text">
              Most players who quit leave on level {worst.level}: {Math.round((worst.quits / worst.starts) * 100)}% of those who start it.
            </p>
          )}
          <div tabIndex={0} role="region" aria-label="Levels" className="mt-3 overflow-x-auto rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
            <table className="w-full min-w-[30rem] text-ui">
              <thead>
                <tr className="border-b border-hairline text-left text-muted-foreground">
                  <th scope="col" className="py-2 pr-3 font-normal">Level</th>
                  <th scope="col" className="py-2 pr-3 font-normal">Reached</th>
                  <th scope="col" className="px-2 py-2 text-right font-normal">Cleared</th>
                  <th scope="col" className="px-2 py-2 text-right font-normal">Failed</th>
                  <th scope="col" className="py-2 pl-2 text-right font-normal">Quit here</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {levels.map((l) => {
                  const quit = l.starts ? l.quits / l.starts : 0;
                  return (
                    <tr key={l.level} className="border-b border-hairline last:border-0">
                      <th scope="row" className="py-2 pr-3 text-left font-normal">{l.level}</th>
                      <td className="w-[40%] py-2 pr-3">
                        <span className="flex items-center gap-2">
                          <span className="h-1.5 flex-1 overflow-hidden rounded-[1px] bg-muted">
                            <span className="block h-full bg-foreground/70" style={{ width: `${(l.starts / max) * 100}%` }} />
                          </span>
                          <span className="w-10 text-right text-caption">{compact(l.starts)}</span>
                        </span>
                      </td>
                      <td className="px-2 py-2 text-right">{pct(l.starts ? l.completes / l.starts : null)}</td>
                      <td className="px-2 py-2 text-right text-muted-foreground">{fmt(l.fails)}</td>
                      <td className={cn("py-2 pl-2 text-right", quit >= 0.3 && "text-ember-text")}>{pct(l.starts ? quit : null)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

function Boards({ boards }: { boards: AnalyticsReport["boards"] }) {
  return (
    <section className="rounded-xl border border-border bg-card p-4" aria-labelledby="boards">
      <h3 id="boards" className="label-meta text-muted-foreground">Leaderboards</h3>
      {boards.every((b) => b.top.length === 0) ? (
        <p className="py-6 text-center text-ui text-muted-foreground">No scores yet.</p>
      ) : (
        boards.map((b) => (
          <div key={b.id} className="mt-3">
            <p className="flex items-center gap-1.5 text-ui font-medium">
              <Trophy className="size-3.5 text-ember" aria-hidden /> {b.title}
            </p>
            <ol className="mt-1.5 flex flex-col">
              {b.top.map((e) => (
                <li key={e.playerId} className="flex items-center gap-3 border-b border-hairline py-1.5 text-ui last:border-0">
                  <span className="w-5 text-caption text-muted-foreground tabular-nums">{e.rank}</span>
                  <span className="min-w-0 flex-1 truncate">{e.name}</span>
                  <span className="text-caption tabular-nums">{scoreText(e.score, b.unit)}</span>
                </li>
              ))}
            </ol>
          </div>
        ))
      )}
    </section>
  );
}

function Events({ events }: { events: AnalyticsReport["events"] }) {
  if (events.length === 0) return null;
  const max = Math.max(1, ...events.map((e) => e.count));
  return (
    <section className="rounded-xl border border-border bg-card p-4" aria-labelledby="events">
      <h3 id="events" className="label-meta text-muted-foreground">Moments</h3>
      <ul className="mt-3 flex flex-col gap-2">
        {events.map((e) => (
          <li key={e.name} className="grid grid-cols-[minmax(0,7rem)_1fr_auto] items-center gap-3 text-ui">
            <span className="truncate font-mono text-caption">{e.name}</span>
            <span className="h-1.5 overflow-hidden rounded-[1px] bg-muted">
              <span className="block h-full bg-ember/80" style={{ width: `${(e.count / max) * 100}%` }} />
            </span>
            <span className="text-caption text-muted-foreground tabular-nums">
              {compact(e.count)}
              {e.average !== null ? ` · avg ${Math.round(e.average * 10) / 10}` : ""}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
