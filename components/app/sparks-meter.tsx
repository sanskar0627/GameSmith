import Link from "next/link";
import { Spark } from "@/components/brand/spark";
import { cn } from "@/lib/utils";

const CELLS = 24;

export function SparksMeter({ used, allowance, extra = 0 }: { used: number; allowance: number; extra?: number }) {
  const pct = Math.min(100, Math.round((used / Math.max(1, allowance)) * 100));
  const left = Math.max(0, allowance - used);
  const low = pct >= 85;
  const lit = Math.round(((100 - pct) / 100) * CELLS);
  return (
    <Link
      href="/settings/billing"
      className="group/sparks mx-1 mb-1 block rounded-md border border-transparent px-2 py-2 transition-colors hover:border-sidebar-border hover:bg-sidebar-accent group-data-[collapsible=icon]:hidden"
    >
      <span className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-caption font-medium text-foreground">
          <Spark size={7} className={low ? "text-ember" : "text-foreground"} />
          Sparks
        </span>
        <span className="text-caption tabular-nums">
          <span className={cn("font-medium", low ? "text-ember-text" : "text-foreground")}>{left.toLocaleString("en-US")}</span>
          <span className="text-muted-foreground"> / {allowance.toLocaleString("en-US")}</span>
        </span>
        <span className="sr-only">
          {" "}sparks left this period. View usage and billing.
        </span>
      </span>
      <span aria-hidden className="mt-2 grid gap-[2px]" style={{ gridTemplateColumns: `repeat(${CELLS}, minmax(0, 1fr))` }}>
        {Array.from({ length: CELLS }, (_, i) => (
          <span
            key={i}
            className={cn(
              "h-1.5 rounded-[1px]",
              i < lit ? (low ? "bg-ember" : "bg-foreground/80") : "bg-sidebar-accent group-hover/sparks:bg-sidebar-border",
            )}
          />
        ))}
      </span>
      <span className="mt-1.5 flex items-center justify-between text-caption text-muted-foreground">
        <span>{low ? "Running low" : "This period"}</span>
        {extra > 0 && <span className="tabular-nums">+{extra.toLocaleString("en-US")} from packs</span>}
      </span>
    </Link>
  );
}
