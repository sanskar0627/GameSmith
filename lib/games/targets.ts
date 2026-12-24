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

export function normalizeTargets(values: readonly unknown[] | null | undefined): Target[] {
  const set = new Set((values ?? []).filter(isTarget));
  const list = TARGETS.filter((t) => set.has(t));
  return list.length ? list : ["web"];
}

export function isMobileTarget(targets: readonly Target[]): boolean {
  return targets.includes("android") || targets.includes("ios");
}
