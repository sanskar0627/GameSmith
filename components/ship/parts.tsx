"use client";

import type { ReactNode } from "react";
import { STORE_STATUS_LABELS, WIZARD_STEPS, type StoreKind, type WizardStep } from "@/lib/ship/types";
import { cn } from "@/lib/utils";
import { useShip } from "./ship-context";

/** Pieces shared by the ship wizard and its steps (kept apart so steps don't import the wizard). */

export const STEP_LABELS: Record<WizardStep, string> = {
  platforms: "Platforms",
  identity: "App identity",
  art: "Icon and screenshots",
  listing: "Store listing",
  privacy: "Privacy",
  build: "Build and test",
  release: "Release",
};

export const STORE_NAMES: Record<StoreKind, string> = { google_play: "Google Play", app_store: "App Store" };

export function StatusChip({ store, className }: { store: StoreKind; className?: string }) {
  const { state } = useShip();
  const status = state.stores[store].status;
  return (
    <span
      className={cn(
        "label-pixel inline-flex items-center gap-1.5 rounded-sm border px-1.5 py-1",
        status === "live" ? "border-success/40 text-success" : "border-border text-muted-foreground",
        className,
      )}
    >
      <span
        aria-hidden
        className={cn(
          "size-1.5 rounded-[1px]",
          status === "draft" ? "border border-current" : status === "live" ? "bg-success" : "bg-ember",
          status === "building" && "animate-pulse",
        )}
      />
      {STORE_STATUS_LABELS[status]}
    </span>
  );
}

/** Store status + launch checklist summary (desktop side column; also shown inline on Release). */
export function StoreCard({ store }: { store: StoreKind }) {
  const { state, go } = useShip();
  const info = state.stores[store];
  const wanted = store === "google_play" ? state.targets.includes("android") : state.targets.includes("ios");
  const done = info.checklist.filter((i) => i.ok).length;
  return (
    <section className={cn("rounded-lg border border-border bg-card p-4", !wanted && "opacity-70")} aria-label={`${STORE_NAMES[store]} status`}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-medium">{STORE_NAMES[store]}</h2>
        <StatusChip store={store} />
      </div>
      <div className="mt-3 h-1 overflow-hidden rounded-full bg-muted" aria-hidden>
        <div className="h-full bg-foreground/70 transition-[width]" style={{ width: `${Math.round((done / Math.max(1, info.checklist.length)) * 100)}%` }} />
      </div>
      <p className="mt-2 text-[13px] text-muted-foreground">
        {info.blocking === 0 ? "Nothing blocking. Ready when you are." : `${info.blocking} thing${info.blocking === 1 ? "" : "s"} to fix before uploading.`}
      </p>
      <button type="button" onClick={() => go("release")} className="mt-2 text-[13px] text-ember-text underline-offset-4 hover:underline">
        Open the checklist
      </button>
    </section>
  );
}

/** Step frame: serif title, one-line why, content, footer actions. */
export function StepFrame({
  title,
  intro,
  children,
  footer,
}: {
  title: string;
  intro: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="max-w-2xl">
      <h2 className="font-display text-display-sm sm:text-display-md">{title}</h2>
      <p className="mt-2 max-w-xl text-[15px] text-muted-foreground">{intro}</p>
      <div className="mt-8 flex flex-col gap-8">{children}</div>
      {footer && <div className="mt-10 flex flex-wrap items-center gap-3 border-t border-hairline pt-6">{footer}</div>}
    </div>
  );
}

export function Panel({ title, description, children, className }: { title?: ReactNode; description?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn("rounded-lg border border-border bg-card p-4 sm:p-5", className)}>
      {title && <h3 className="text-[15px] font-medium">{title}</h3>}
      {description && <p className="mt-1 text-[13px] text-muted-foreground">{description}</p>}
      <div className={cn(title || description ? "mt-4" : undefined)}>{children}</div>
    </section>
  );
}

export function nextStep(step: WizardStep): WizardStep | null {
  const i = WIZARD_STEPS.indexOf(step);
  return WIZARD_STEPS[i + 1] ?? null;
}
