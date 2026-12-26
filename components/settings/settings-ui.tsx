import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function SettingsIntro({
  eyebrow,
  title,
  description,
  aside,
  children,
}: {
  eyebrow: string;
  title: ReactNode;
  description?: ReactNode;
  aside?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className="relative isolate overflow-hidden rounded-xl border border-border bg-card">
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 bg-dots text-foreground/70 [--dots-gap:14px] [mask-image:linear-gradient(115deg,transparent_35%,black_100%)]" />
      <div className="flex flex-col gap-5 p-5 sm:p-6 @2xl:flex-row @2xl:items-end @2xl:justify-between">
        <div className="min-w-0 max-w-lg">
          <p className="label-pixel text-muted-foreground">{eyebrow}</p>
          <h1 className="mt-3 font-display text-display-sm">{title}</h1>
          {description && <p className="mt-1.5 text-ui text-muted-foreground">{description}</p>}
        </div>
        {aside && <div className="shrink-0">{aside}</div>}
      </div>
      {children && <div className="border-t border-hairline">{children}</div>}
    </header>
  );
}

export function SectionHeading({ title, description, action }: { title: string; description?: string; action?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h2 className="text-body font-medium">{title}</h2>
        {description && <p className="mt-0.5 text-ui text-muted-foreground">{description}</p>}
      </div>
      {action}
    </div>
  );
}

export type StatusTone = "ok" | "warn" | "bad" | "idle";

export function StatusChip({ tone, children, className }: { tone: StatusTone; children: ReactNode; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-5 shrink-0 items-center gap-1.5 rounded-sm border px-1.5 text-caption font-medium whitespace-nowrap",
        tone === "ok" && "border-success/30 bg-success/10 text-success",
        tone === "warn" && "border-border bg-muted text-foreground",
        tone === "bad" && "border-destructive/30 bg-destructive/10 text-destructive",
        tone === "idle" && "border-border text-muted-foreground",
        className,
      )}
    >
      <span
        aria-hidden
        className={cn(
          "size-1.5 rounded-[1px]",
          tone === "ok" && "bg-success",
          tone === "warn" && "bg-ember",
          tone === "bad" && "bg-destructive",
          tone === "idle" && "bg-muted-foreground/50",
        )}
      />
      {children}
    </span>
  );
}
