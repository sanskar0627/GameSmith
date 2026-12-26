import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function SectionHeading({
  index,
  eyebrow,
  title,
  aside,
  className,
}: {
  index: string;
  eyebrow: string;
  title: ReactNode;
  aside?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-wrap items-end justify-between gap-6", className)}>
      <div>
        <p className="label-pixel flex items-center gap-3 text-muted-foreground">
          <span className="rounded-sm border border-border bg-card px-1.5 py-0.5 text-foreground tabular-nums">{index}</span>
          {eyebrow}
        </p>
        <h2 className="mt-4 max-w-xl font-display text-display-md text-balance sm:text-display-lg">{title}</h2>
      </div>
      {aside && <div className="max-w-xs text-sm leading-relaxed text-muted-foreground">{aside}</div>}
    </div>
  );
}
