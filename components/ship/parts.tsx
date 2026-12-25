"use client";

import type { ReactNode } from "react";
import { STORE_STATUS_LABELS, WIZARD_STEPS, type StoreKind, type WizardStep } from "@/lib/ship/types";
import { cn } from "@/lib/utils";
import { useShip } from "./ship-context";

export const STEP_LABELS: Record<WizardStep, string> = {
  platforms: "Platforms",
  identity: "App identity",
  art: "Icon and screenshots",
  listing: "Store listing",
  privacy: "Privacy",
  build: "Build and test",
  release: "Release",
  portals: "Web portals",
};

export const STORE_NAMES: Record<StoreKind, string> = { google_play: "Google Play", app_store: "App Store" };

export function StatusChip({ store, className }: { store: StoreKind; className?: string }) {
  const { state } = useShip();
  const { status, blocking } = state.stores[store];
  const label = status === "ready" && blocking > 0 ? "Build ready" : STORE_STATUS_LABELS[status];
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 text-caption font-medium",
        status === "live" ? "text-success" : "text-muted-foreground",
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
      {label}
    </span>
  );
}

export function StoreCard({ store }: { store: StoreKind }) {
  const { state, go } = useShip();
  const info = state.stores[store];
  const wanted = store === "google_play" ? state.targets.includes("android") : state.targets.includes("ios");
  const done = info.checklist.filter((i) => i.ok).length;
  return (
    <section className={cn("rounded-xl border border-border bg-card p-4", !wanted && "bg-transparent")} aria-label={`${STORE_NAMES[store]} status`}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-medium">{STORE_NAMES[store]}</h2>
        <StatusChip store={store} />
      </div>
      <div className="mt-3 h-1 overflow-hidden rounded-full bg-muted" aria-hidden>
        <div className="h-full bg-foreground/70 transition-[width]" style={{ width: `${Math.round((done / Math.max(1, info.checklist.length)) * 100)}%` }} />
      </div>
      <p className="mt-2 text-ui text-muted-foreground">
        {info.blocking === 0 ? "Nothing blocking. Ready when you are." : `${info.blocking} thing${info.blocking === 1 ? "" : "s"} to fix before uploading.`}
      </p>
      <button type="button" onClick={() => go("release")} className="mt-2 text-ui font-medium text-foreground underline-offset-4 hover:underline">
        Open the checklist
      </button>
    </section>
  );
}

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
      <p className="mt-2 max-w-xl text-body text-muted-foreground">{intro}</p>
      <div className="mt-8 flex flex-col gap-8">{children}</div>
      {footer && <div className="mt-10 flex flex-wrap items-center gap-3 border-t border-hairline pt-6">{footer}</div>}
    </div>
  );
}

export function Panel({ title, description, children, className }: { title?: ReactNode; description?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn("rounded-xl border border-border bg-card p-4 sm:p-5", className)}>
      {title && <h3 className="text-body font-medium">{title}</h3>}
      {description && <p className="mt-1 text-ui text-muted-foreground">{description}</p>}
      <div className={cn(title || description ? "mt-4" : undefined)}>{children}</div>
    </section>
  );
}

export function nextStep(step: WizardStep): WizardStep | null {
  const i = WIZARD_STEPS.indexOf(step);
  return WIZARD_STEPS[i + 1] ?? null;
}
