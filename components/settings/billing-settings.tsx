"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ArrowRight, Check, ExternalLink, KeyRound } from "lucide-react";
import { DitherProgress } from "@/components/brand/pixel-loader";
import { Spark } from "@/components/brand/spark";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import type { OfferId, Pack, PaymentRow, Plan, UsageSummary } from "@/lib/billing/types";
import { openBillingPortalAction, startCheckoutAction } from "@/lib/server/billing/actions";
import { daysUntil } from "@/lib/format";
import { cn } from "@/lib/utils";
import { SectionHeading, SettingsIntro, StatusChip } from "./settings-ui";

export type RunCosts = { model: string; build: number; edit: number };

const fmt = (n: number) => n.toLocaleString("en-US");

function money(amount: number, currency: string) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: currency.toUpperCase() }).format(amount / 100);
}

function perThousand(price: number, sparks: number) {
  return sparks > 0 ? `$${((price * 1000) / sparks).toFixed(2)}` : "$0";
}

function reach(sparks: number, costs: RunCosts) {
  const games = Math.floor(sparks / costs.build);
  const edits = Math.floor(sparks / costs.edit);
  const gamesText = games >= 1 ? `${fmt(games)} new ${games === 1 ? "game" : "games"}` : "a small game on a lighter model";
  const editsText = `${fmt(edits)} ${edits === 1 ? "edit" : "edits"}`;
  const line = games >= 1 ? `About ${gamesText} or ${editsText}` : `About ${editsText}, or ${gamesText}`;
  return { gamesText, editsText, line };
}

export function BillingSettings({
  usage,
  plans,
  packs,
  payments,
  costs,
}: {
  usage: UsageSummary;
  plans: Plan[];
  packs: Pack[];
  payments: PaymentRow[];
  costs: RunCosts;
}) {
  const pct = usage.allowance > 0 ? Math.min(100, Math.round((usage.used / usage.allowance) * 100)) : 0;
  const days = daysUntil(usage.resetsAt);
  const max = Math.max(...usage.byGame.map((g) => g.sparks), 1);
  const current = plans.find((p) => p.id === usage.plan);
  const paid = usage.plan !== "free";
  const available = usage.granted + usage.purchased;
  const packRate = Math.max(...packs.map((p) => p.price / p.sparks), 0);
  const [pending, startTransition] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  useCheckoutReturnToast();

  const go = (key: string, action: () => Promise<{ ok: true; url: string } | { ok: false; error: string }>) => {
    setBusy(key);
    startTransition(async () => {
      const result = await action();
      if (result.ok) {
        window.location.assign(result.url);
        return;
      }
      setBusy(null);
      toast.add({ type: "error", title: "Couldn’t open checkout", description: result.error });
    });
  };
  const checkout = (offer: OfferId) => go(offer, () => startCheckoutAction(offer));
  const portal = () => go("portal", () => openBillingPortalAction());

  const period = paid ? (usage.cancelsAtPeriodEnd ? "Plan ends" : "Renews") : "Resets";

  return (
    <div className="flex flex-col gap-10">
      <SettingsIntro
        eyebrow="Plans & billing"
        title={<>{current?.name ?? "Spark"} plan</>}
        description={
          <span suppressHydrationWarning>
            {period} in {days} {days === 1 ? "day" : "days"}. {fmt(usage.allowance)} sparks a month
            {paid ? `, $${current?.priceMonthly ?? 0} billed monthly.` : ", free."}
          </span>
        }
        aside={
          <div className="flex flex-col gap-1 @2xl:items-end">
            <p className="flex items-baseline gap-2">
              <Spark size={10} className="self-center" />
              <span className="font-display text-display-md tabular-nums">{fmt(available)}</span>
            </p>
            <span className="text-caption text-muted-foreground">sparks available</span>
          </div>
        }
      >
        <div className="px-5 pt-4 pb-5 sm:px-6">
          <div className="flex items-center justify-between gap-3 text-caption text-muted-foreground">
            <span>
              <span className="text-foreground tabular-nums">{fmt(usage.used)}</span> of {fmt(usage.allowance)} used this period
            </span>
            <span className="tabular-nums">{pct}%</span>
          </div>
          <DitherProgress value={pct} className="mt-2 h-2" label="Allowance used this period" />
          <dl className="mt-4 grid grid-cols-3 gap-4 text-ui">
            <Stat label="Allowance left" value={fmt(usage.granted)} hint="Resets each period" />
            <Stat label="Pack sparks" value={fmt(usage.purchased)} hint="Never expire" />
            <Stat label="Held by builds" value={fmt(usage.reserved)} hint="Unused come back" />
          </dl>
        </div>
      </SettingsIntro>

      <section>
        <SectionHeading title="Two ways to pay" description="Pick per model, at any time. You can use both." />
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col rounded-xl border border-ember/40 bg-card p-5">
            <span className="flex items-center gap-2 text-sm font-medium">
              <span className="grid size-7 place-items-center rounded-md border border-ember/40 bg-ember/10">
                <Spark size={9} />
              </span>
              Sparks
            </span>
            <p className="mt-3 text-ui text-muted-foreground">
              No setup. Runs on our models draw from your monthly allowance first, then from pack sparks.
            </p>
            <p className="mt-auto pt-4 text-caption text-muted-foreground">
              A new game takes about <span className="text-foreground tabular-nums">{fmt(costs.build)}</span> sparks, an
              edit about <span className="text-foreground tabular-nums">{fmt(costs.edit)}</span>.
            </p>
          </div>
          <div className="flex flex-col rounded-xl border border-border bg-card p-5">
            <span className="flex items-center gap-2 text-sm font-medium">
              <span className="grid size-7 place-items-center rounded-md border border-border bg-muted">
                <KeyRound className="size-3.5" />
              </span>
              Your own API key
            </span>
            <p className="mt-3 text-ui text-muted-foreground">
              Runs on your own key bill your provider directly and use no sparks.
            </p>
            <Link
              href="/settings/keys"
              className="mt-auto inline-flex items-center gap-1 pt-4 text-caption font-medium text-foreground underline-offset-4 hover:underline"
            >
              Manage API keys <ArrowRight className="size-3" />
            </Link>
          </div>
        </div>
      </section>

      <section>
        <SectionHeading title="Plans" description="A fresh sparks allowance every month. Unused allowance doesn't roll over." />
        <ul className="grid gap-3 lg:grid-cols-3">
          {plans.map((plan) => {
            const isCurrent = plan.id === usage.plan;
            const featured = plan.id === "forge";
            const fit = reach(plan.sparks, costs);
            const rate = plan.sparks > 0 ? plan.priceMonthly / plan.sparks : 0;
            const save = plan.priceMonthly > 0 && packRate > 0 ? Math.round((1 - rate / packRate) * 100) : 0;
            return (
              <li
                key={plan.id}
                className={cn(
                  "relative flex flex-col rounded-xl border bg-card p-5",
                  featured ? "border-ember/60 ring-4 ring-ember/10" : "border-border",
                )}
              >
                {featured && (
                  <span className="absolute -top-2.5 left-5 inline-flex h-5 items-center gap-1 rounded-sm bg-ember px-1.5 text-caption font-medium text-ember-foreground">
                    <Spark size={7} className="text-ember-foreground" /> Recommended
                  </span>
                )}
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium">{plan.name}</span>
                  {isCurrent ? (
                    <StatusChip tone="ok">Current</StatusChip>
                  ) : save > 0 ? (
                    <StatusChip tone="idle">Save {save}% vs packs</StatusChip>
                  ) : null}
                </div>
                <p className="mt-3 flex items-baseline gap-1">
                  <span className="font-display text-display-md">${plan.priceMonthly}</span>
                  <span className="text-sm text-muted-foreground">/ month</span>
                </p>
                <p className="mt-1 text-caption text-muted-foreground">
                  {plan.priceMonthly > 0 ? `${perThousand(plan.priceMonthly, plan.sparks)} per 1,000 sparks` : "No card needed"}
                </p>
                <div className="mt-4 rounded-lg border border-hairline bg-muted/40 px-3 py-2.5">
                  <p className="flex items-center gap-1.5 text-sm font-medium tabular-nums">
                    <Spark size={8} /> {fmt(plan.sparks)} sparks
                  </p>
                  <p className="mt-0.5 text-caption text-muted-foreground">
                    {fit.line}
                  </p>
                </div>
                <ul className="mt-4 flex flex-1 flex-col gap-1.5 text-ui">
                  {plan.perks.map((perk) => (
                    <li key={perk} className="flex items-start gap-2">
                      <Check className={cn("mt-0.5 size-3.5 shrink-0", featured ? "text-ember" : "text-muted-foreground")} /> {perk}
                    </li>
                  ))}
                </ul>
                <div className="mt-5">
                  {isCurrent ? (
                    <Button variant="outline" size="sm" className="w-full" disabled>
                      Your plan
                    </Button>
                  ) : plan.id === "free" || paid ? (
                    <Button variant="outline" size="sm" className="w-full" onClick={portal} disabled={pending || !paid}>
                      {paid ? (busy === "portal" ? "Opening…" : "Change in billing portal") : "Included"}
                    </Button>
                  ) : (
                    <Button
                      variant={featured ? "ember" : "outline"}
                      size="sm"
                      className="w-full"
                      disabled={pending}
                      onClick={() => checkout(plan.id as OfferId)}
                    >
                      {busy === plan.id ? "Opening checkout…" : `Upgrade to ${plan.name}`}
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
        <p className="mt-3 text-caption text-muted-foreground">
          Game counts are typical runs on {costs.model}. Lighter models stretch sparks further, heavier ones use more.
        </p>
      </section>

      <section>
        <SectionHeading title="Sparks packs" description="One-time top-ups for any plan. Pack sparks never expire." />
        <ul className="grid gap-3 sm:grid-cols-2">
          {packs.map((pack) => {
            const fit = reach(pack.sparks, costs);
            return (
              <li key={pack.id} className="flex items-center justify-between gap-4 rounded-xl border border-border bg-card p-4">
                <span className="flex min-w-0 items-center gap-3">
                  <span className="grid size-10 shrink-0 place-items-center rounded-md border border-border bg-muted">
                    <Spark size={11} />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-medium tabular-nums">
                      {fmt(pack.sparks)} sparks <span className="text-muted-foreground">· ${pack.price}</span>
                    </span>
                    <span className="block text-caption text-muted-foreground">
                      {perThousand(pack.price, pack.sparks)} per 1,000 · about {fit.gamesText}
                    </span>
                  </span>
                </span>
                <Button variant="outline" size="sm" disabled={pending} onClick={() => checkout(pack.id)}>
                  {busy === pack.id ? "Opening…" : "Buy"}
                </Button>
              </li>
            );
          })}
        </ul>
      </section>

      {usage.byGame.length > 0 && (
        <section>
          <SectionHeading
            title="Sparks by game"
            description="This period."
            action={
              <Link href="/settings/usage" className="text-caption font-medium text-muted-foreground hover:text-foreground">
                Full usage
              </Link>
            }
          />
          <ul className="flex flex-col gap-2.5 rounded-xl border border-border bg-card p-4">
            {usage.byGame.map((g) => (
              <li key={g.gameId} className="grid grid-cols-[minmax(0,10rem)_1fr_auto] items-center gap-3 text-ui">
                <span className="truncate">{g.title}</span>
                <span className="h-1.5 overflow-hidden rounded-[1px] bg-muted">
                  <span className="block h-full bg-ember/80" style={{ width: `${(g.sparks / max) * 100}%` }} />
                </span>
                <span className="text-caption tabular-nums text-muted-foreground">{fmt(g.sparks)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <SectionHeading
          title="Payments"
          action={
            payments.length > 0 ? (
              <Button variant="outline" size="sm" onClick={portal} disabled={pending}>
                {busy === "portal" ? "Opening…" : "Invoices and payment method"} <ExternalLink data-icon="inline-end" />
              </Button>
            ) : undefined
          }
        />
        {payments.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-ui text-muted-foreground">
            No payments yet. They&rsquo;ll appear here after your first purchase.
          </p>
        ) : (
          <ul className="divide-y divide-hairline rounded-xl border border-border bg-card">
            {payments.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3 text-ui">
                <span className="min-w-0">
                  <span className="block font-medium">{p.description}</span>
                  <span className="block text-muted-foreground" suppressHydrationWarning>
                    {new Date(p.createdAt).toLocaleDateString("en-US", { dateStyle: "medium" })} · {fmt(p.sparks)} sparks
                  </span>
                </span>
                <span className="flex items-center gap-2 tabular-nums">
                  {p.status === "refunded" && <Badge variant="secondary">Refunded</Badge>}
                  {money(p.amount, p.currency)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-caption text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-lg font-medium tabular-nums">{value}</dd>
      {hint && <dd className="text-caption text-muted-foreground">{hint}</dd>}
    </div>
  );
}

function useCheckoutReturnToast() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const shown = useRef(false);
  useEffect(() => {
    if (params.get("checkout") !== "success" || shown.current) return;
    shown.current = true;
    toast.add({ title: "Payment received", description: "Your sparks will appear in a few seconds." });
    router.replace(pathname);
    setTimeout(() => router.refresh(), 4000);
  }, [params, router, pathname]);
}
