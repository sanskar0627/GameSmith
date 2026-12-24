import { formatDistanceToNowStrict } from "date-fns";

/** "2h ago", "3d ago". Short, for dense metadata rows. */
export function timeAgo(iso: string) {
  const s = formatDistanceToNowStrict(new Date(iso), { roundingMethod: "floor" });
  return (
    s
      .replace(/ seconds?/, "s")
      .replace(/ minutes?/, "m")
      .replace(/ hours?/, "h")
      .replace(/ days?/, "d")
      .replace(/ months?/, "mo")
      .replace(/ years?/, "y") + " ago"
  );
}

/** Whole days from now until `iso` (never negative). */
export function daysUntil(iso: string) {
  return Math.max(0, Math.ceil((Date.parse(iso) - Date.now()) / 86_400_000));
}

/** 1.4 MB, 820 KB. */
export function formatBytes(bytes: number) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(bytes >= 10 * 1024 * 1024 ? 0 : 1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
