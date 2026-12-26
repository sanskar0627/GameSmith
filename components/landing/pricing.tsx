import Link from "next/link";
import { Show, SignUpButton } from "@clerk/nextjs";
import { Check, KeyRound } from "lucide-react";
import { Spark } from "@/components/brand/spark";
import { DotGrid } from "@/components/landing/dot-grid";
import { SectionHeading } from "@/components/landing/section-heading";
import { Button, buttonVariants } from "@/components/ui/button";
import { PACKS, PLANS } from "@/lib/billing/pricing";
import type { Plan } from "@/lib/billing/types";
import { cn } from "@/lib/utils";

const FEATURED = "forge";

const fmt = (n: number) => n.toLocaleString("en-US");

function perThousand(price: number, sparks: number) {
  return `$${((price / sparks) * 1000).toFixed(2)}`;
}

function PlanAction({ plan, featured }: { plan: Plan; featured: boolean }) {
  const label = plan.priceMonthly === 0 ? "Start free" : `Choose ${plan.name}`;
  const variant = featured ? "ember" : "outline";
  return (
    <>
      <Show when="signed-out">
        <SignUpButton>
          <Button variant={variant} className="w-full">
            {label}
          </Button>
        </SignUpButton>
      </Show>
      <Show when="signed-in">
        <Link href="/settings/billing" className={buttonVariants({ variant, className: "w-full" })}>
          {plan.priceMonthly === 0 ? "View your plan" : label}
        </Link>
      </Show>
    </>
  );
}

export function Pricing() {
  return (
    <section id="pricing" className="scroll-mt-16">
      <div className="mx-auto w-full max-w-6xl px-4 pt-24 pb-28 sm:px-8">
        <SectionHeading
          index="04"
          eyebrow="Pricing"
          title="Pay in sparks, only for what Smith builds."
          aside="Every build spends sparks for the model work it takes. Your monthly sparks refresh each period; packs never expire."
        />
        <ul className="mt-12 grid gap-5 lg:grid-cols-3">
          {PLANS.map((plan) => {
            const featured = plan.id === FEATURED;
            return (
              <li
                key={plan.id}
                className={cn(
                  "relative isolate flex flex-col overflow-hidden rounded-xl border bg-card/85 backdrop-blur-sm transition-[border-color,translate,box-shadow] duration-200 ease-forge hover:-translate-y-0.5 hover:shadow-float",
                  featured ? "border-ember/50 shadow-float" : "border-border hover:border-foreground/15",
                )}
              >
                {featured && <span aria-hidden className="absolute inset-x-0 top-0 h-0.5 bg-ember" />}
                <div className="relative isolate border-b border-hairline px-6 pt-6 pb-5">
                  {featured && <DotGrid gap={12} fade="radial" className="-z-10 text-ember opacity-60" />}
                  <div className="flex items-center justify-between gap-3">
                    <h3 className="flex items-center gap-2 font-medium">
                      {featured && <Spark size={7} className="text-ember" />}
                      {plan.name}
                    </h3>
                    {featured && (
                      <span className="label-pixel rounded-sm bg-ember-soft px-1.5 py-1 text-ember-text">Recommended</span>
                    )}
                  </div>
                  <p className="mt-4 flex items-baseline gap-1.5">
                    <span className="font-display text-display-lg tabular-nums">${plan.priceMonthly}</span>
                    <span className="text-ui text-muted-foreground">{plan.priceMonthly === 0 ? "forever" : "per month"}</span>
                  </p>
                  <p className="mt-1 text-ui text-muted-foreground">
                    <span className="font-medium text-foreground tabular-nums">{fmt(plan.sparks)}</span> sparks a month
                    {plan.priceMonthly > 0 && (
                      <span className="tabular-nums"> · {perThousand(plan.priceMonthly, plan.sparks)} per 1,000</span>
                    )}
                  </p>
                </div>
                <ul className="flex flex-1 flex-col gap-2.5 px-6 py-5 text-ui">
                  {plan.perks.map((perk) => (
                    <li key={perk} className="flex items-start gap-2">
                      <Check className="mt-0.5 size-3.5 shrink-0 text-ember-text" aria-hidden />
                      <span>{perk}</span>
                    </li>
                  ))}
                </ul>
                <div className="px-6 pb-6">
                  <PlanAction plan={plan} featured={featured} />
                </div>
              </li>
            );
          })}
        </ul>
        <div className="mt-5 grid gap-5 md:grid-cols-2">
          <div className="flex flex-col gap-3 rounded-xl border border-border bg-card/85 px-6 py-5 backdrop-blur-sm sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="font-medium">Need more mid-month?</p>
              <p className="text-ui text-muted-foreground">One-time sparks packs work on any plan and never expire.</p>
            </div>
            <ul className="flex shrink-0 gap-2">
              {PACKS.map((pack) => (
                <li key={pack.id} className="rounded-md border border-hairline bg-surface px-3 py-2 text-center">
                  <p className="text-sm font-medium tabular-nums">${pack.price}</p>
                  <p className="text-caption text-muted-foreground tabular-nums">{fmt(pack.sparks)} sparks</p>
                </li>
              ))}
            </ul>
          </div>
          <div className="flex items-center gap-4 rounded-xl border border-border bg-card/85 px-6 py-5 backdrop-blur-sm">
            <span className="grid size-9 shrink-0 place-items-center rounded-md border border-border bg-surface">
              <KeyRound className="size-4 text-muted-foreground" aria-hidden />
            </span>
            <div>
              <p className="font-medium">Bring your own key</p>
              <p className="text-ui text-muted-foreground">
                Add an Anthropic, OpenAI or OpenRouter key in settings. Runs on your key spend no sparks, on every plan.
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
