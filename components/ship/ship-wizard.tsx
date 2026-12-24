"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Check } from "lucide-react";
import { PageHeader } from "@/components/app/page-header";
import { buttonVariants } from "@/components/ui/button";
import type { ShipState } from "@/lib/server/ship/state";
import { WIZARD_STEPS, type WizardStep } from "@/lib/ship/types";
import { cn } from "@/lib/utils";
import { STEP_LABELS, StoreCard } from "./parts";
import { ShipProvider, useShip } from "./ship-context";
import { ArtStep } from "./steps-art";
import { IdentityStep, ListingStep, PlatformsStep, PrivacyStep } from "./steps-basics";
import { BuildStep } from "./steps-build";
import { PortalsStep } from "./steps-portals";
import { ReleaseStep } from "./steps-release";

/**
 * Ship to the app stores: a step-by-step wizard that saves as it goes and
 * reopens where the owner left off. Each step is one decision; the launch
 * checklist on the right says what still blocks each store.
 */
export function ShipWizard({ initial, initialStep }: { initial: ShipState; initialStep?: WizardStep }) {
  const firstOpen = WIZARD_STEPS.find((s) => !initial.project.completedSteps.includes(s)) ?? "release";
  const [step, setStep] = useState<WizardStep>(initialStep ?? firstOpen);
  const top = useRef<HTMLDivElement>(null);
  const go = (next: WizardStep) => {
    setStep(next);
    const url = new URL(window.location.href);
    url.searchParams.set("step", next);
    window.history.replaceState(null, "", url);
    top.current?.scrollIntoView({ block: "start" });
  };
  return (
    <ShipProvider initial={initial} step={step} go={go}>
      <div ref={top} className="flex min-h-dvh flex-col">
        <ShipHeader />
        <Poller />
        <div className="mx-auto grid w-full max-w-6xl flex-1 grid-cols-1 content-start gap-8 px-4 pt-6 pb-24 sm:px-6 lg:grid-cols-[220px_minmax(0,1fr)] lg:gap-10 xl:grid-cols-[220px_minmax(0,1fr)_280px]">
          <StepNav />
          {/* The app shell is already the page's <main>. */}
          <div className="min-w-0">
            <StepBody />
          </div>
          {/* Store status: a side rail on wide screens, below the step everywhere else. */}
          <aside aria-label="Store status" className="lg:col-span-2 xl:col-span-1">
            <div className="grid gap-4 sm:grid-cols-2 xl:sticky xl:top-16 xl:grid-cols-1">
              <StoreCard store="google_play" />
              <StoreCard store="app_store" />
            </div>
          </aside>
        </div>
      </div>
    </ShipProvider>
  );
}

function ShipHeader() {
  const { state } = useShip();
  return (
    <PageHeader
      eyebrow="Ship"
      title={state.gameTitle}
      actions={
        <Link href={`/g/${state.gameId}`} className={buttonVariants({ variant: "ghost", size: "sm", className: "text-muted-foreground" })}>
          <ArrowLeft data-icon="inline-start" /> <span className="max-sm:sr-only">Back to workspace</span>
        </Link>
      }
    />
  );
}

/** Follows builds and background tasks while they run. */
function Poller() {
  const { state, setState } = useShip();
  const running =
    state.builds.some((b) => b.status === "queued" || b.status === "building") || state.project.activity?.status === "running";
  useEffect(() => {
    if (!running) return;
    let stop = false;
    const tick = async () => {
      const res = await fetch(`/api/games/${state.gameId}/ship`, { cache: "no-store" }).catch(() => null);
      if (!stop && res?.ok) setState((await res.json()) as ShipState);
    };
    const id = setInterval(tick, 2500);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, [running, state.gameId, setState]);
  return null;
}

function StepNav() {
  const { state, step, go } = useShip();
  const done = new Set(state.project.completedSteps);
  const ref = useRef<HTMLElement>(null);
  // Phones scroll the step row; keep the current step in view.
  useEffect(() => {
    ref.current?.querySelector('[aria-current="step"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [step]);
  return (
    <nav ref={ref} aria-label="Ship steps" className="lg:sticky lg:top-16 lg:self-start">
      {/* Phones and tablets: a scrollable row. Desktop: a vertical rail. */}
      <ol className="-mx-4 flex gap-1 overflow-x-auto px-4 pb-1 [scrollbar-width:none] max-lg:[mask-image:linear-gradient(to_right,black_calc(100%-1.5rem),transparent)] sm:-mx-6 sm:px-6 lg:mx-0 lg:flex-col lg:overflow-visible lg:px-0 lg:pb-0">
        {WIZARD_STEPS.map((s, i) => {
          const active = s === step;
          const complete = done.has(s);
          return (
            <li key={s} className="shrink-0">
              <button
                type="button"
                onClick={() => go(s)}
                aria-current={active ? "step" : undefined}
                className={cn(
                  "relative flex min-h-10 w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-sm transition-colors",
                  active ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                )}
              >
                {active && <span aria-hidden className="absolute top-2 bottom-2 left-0 hidden w-0.5 bg-ember lg:block" />}
                <span
                  aria-hidden
                  className={cn(
                    "flex size-5 shrink-0 items-center justify-center rounded-sm border font-pixel text-[10px]",
                    complete ? "border-transparent bg-foreground text-background" : "border-border",
                  )}
                >
                  {complete ? <Check className="size-3" /> : i + 1}
                </span>
                <span className="whitespace-nowrap">{STEP_LABELS[s]}</span>
                {complete && <span className="sr-only">(done)</span>}
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

function StepBody() {
  const { step } = useShip();
  switch (step) {
    case "platforms":
      return <PlatformsStep />;
    case "identity":
      return <IdentityStep />;
    case "art":
      return <ArtStep />;
    case "listing":
      return <ListingStep />;
    case "privacy":
      return <PrivacyStep />;
    case "build":
      return <BuildStep />;
    case "release":
      return <ReleaseStep />;
    case "portals":
      return <PortalsStep />;
  }
}
