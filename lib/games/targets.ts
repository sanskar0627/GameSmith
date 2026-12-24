/**
 * Where a game will be played, chosen when it is created (and changeable in
 * the ship wizard). Client safe: used by the composer, the workspace and the
 * server.
 */
export const TARGETS = ["web", "android", "ios"] as const;
export type Target = (typeof TARGETS)[number];

export const ORIENTATIONS = ["landscape", "portrait", "both"] as const;
export type Orientation = (typeof ORIENTATIONS)[number];

export const TARGET_LABELS: Record<Target, string> = {
  web: "Web",
  android: "Android",
  ios: "iPhone and iPad",
};

export const ORIENTATION_LABELS: Record<Orientation, string> = {
  landscape: "Landscape",
  portrait: "Portrait",
  both: "Either way",
};

export function isTarget(value: unknown): value is Target {
  return typeof value === "string" && (TARGETS as readonly string[]).includes(value);
}

export function isOrientation(value: unknown): value is Orientation {
  return typeof value === "string" && (ORIENTATIONS as readonly string[]).includes(value);
}

/** Deduplicated, in canonical order, never empty (defaults to web). */
export function normalizeTargets(values: readonly unknown[] | null | undefined): Target[] {
  const set = new Set((values ?? []).filter(isTarget));
  const list = TARGETS.filter((t) => set.has(t));
  return list.length ? list : ["web"];
}

export function isMobileTarget(targets: readonly Target[]): boolean {
  return targets.includes("android") || targets.includes("ios");
}
