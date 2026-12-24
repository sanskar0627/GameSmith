import Link from "next/link";
import { cn } from "@/lib/utils";

/**
 * This period's allowance at a glance: what is left, as a number and a bar
 * that empties as you build. Turns ember-text when nearly spent.
 * `extra` is pack sparks (never expire), shown below when there are any.
 */
export function SparksMeter({ used, allowance, extra = 0 }: { used: number; allowance: number; extra?: number }) {
  const pct = Math.min(100, Math.round((used / Math.max(1, allowance)) * 100));
  const left = Math.max(0, allowance - used);
  const low = pct >= 85;
  return (
    <Link
      href="/settings/billing"
      className="group/sparks mx-1 mb-1 block rounded-md px-1.5 py-1.5 transition-colors hover:bg-sidebar-accent group-data-[collapsible=icon]:hidden"
    >
      <span className="flex items-center justify-between">
        <span className="label-pixel text-muted-foreground">Sparks</span>
        <span className={cn("font-pixel text-[11px] tabular-nums", low ? "text-ember-text" : "text-muted-foreground")}>
          {left.toLocaleString("en-US")} left
        </span>
        <span className="sr-only">
          {" "}of {allowance.toLocaleString("en-US")} this period. View usage and billing.
        </span>
      </span>
      <span className="mt-1.5 block h-1 overflow-hidden rounded-[1px] bg-sidebar-accent">
        <span className="block h-full bg-ember" style={{ width: `${100 - pct}%` }} />
      </span>
      {extra > 0 && (
        <span className="mt-1 block text-[11px] text-muted-foreground">+{extra.toLocaleString("en-US")} pack sparks</span>
      )}
    </Link>
  );
}
