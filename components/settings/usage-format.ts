/** Number formats and series config shared by the usage page and its chart. */

export const fmt = (n: number) => n.toLocaleString("en-US");

export function compact(n: number) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 10_000 ? 0 : 1)}K`;
  return String(n);
}

export type Metric = "byok" | "sparks";

/** Chart series (the ChartConfig shape from components/ui/chart). */
export const CONFIG = {
  byok: { label: "Your keys", color: "var(--ember)" },
  sparks: { label: "Sparks", color: "var(--foreground)" },
};
