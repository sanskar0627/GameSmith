"use client";

import { Globe, Monitor, Smartphone, Tablet } from "lucide-react";
import {
  ORIENTATION_LABELS,
  ORIENTATIONS,
  TARGET_LABELS,
  TARGETS,
  type Orientation,
  type Target,
} from "@/lib/games/targets";
import { cn } from "@/lib/utils";

const TARGET_ICONS: Record<Target, typeof Globe> = { web: Globe, android: Smartphone, ios: Tablet };

/**
 * "Where will people play?" Multi-select platforms plus orientation (only
 * when a phone is involved). Asked up front because it changes how Smith
 * builds the game: touch controls, safe areas, phone performance.
 */
export function PlatformPicker({
  targets,
  orientation,
  onChange,
  disabled,
  compact,
}: {
  targets: Target[];
  orientation: Orientation;
  onChange: (next: { targets: Target[]; orientation: Orientation }) => void;
  disabled?: boolean;
  compact?: boolean;
}) {
  const mobile = targets.includes("android") || targets.includes("ios");
  const toggle = (t: Target) => {
    const has = targets.includes(t);
    if (has && targets.length === 1) return; // Always at least one.
    const next = has ? targets.filter((x) => x !== t) : TARGETS.filter((x) => x === t || targets.includes(x));
    onChange({ targets: next, orientation });
  };

  return (
    <div className={cn("flex flex-col gap-3", compact ? "items-center" : "items-start")}>
      <fieldset className={cn("flex flex-col gap-2", compact && "items-center")} disabled={disabled}>
        <legend className={cn("mb-2 text-[13px] text-muted-foreground", compact ? "mx-auto text-center" : "sr-only")}>Where will people play?</legend>
        <div className="flex flex-wrap justify-center gap-2">
          {TARGETS.map((t) => {
            const Icon = TARGET_ICONS[t];
            const on = targets.includes(t);
            return (
              <button
                key={t}
                type="button"
                role="checkbox"
                aria-checked={on}
                onClick={() => toggle(t)}
                className={cn(
                  "inline-flex min-h-9 items-center gap-1.5 rounded-sm border px-3 py-1.5 text-[13px] transition-colors disabled:opacity-50",
                  on
                    ? "border-foreground/70 bg-foreground/[0.04] text-foreground"
                    : "border-border text-muted-foreground hover:border-ember/50 hover:text-foreground",
                )}
              >
                <Icon className="size-3.5" aria-hidden />
                {TARGET_LABELS[t]}
                {on && <span className="ml-0.5 size-1.5 rounded-[1px] bg-ember" aria-hidden />}
              </button>
            );
          })}
        </div>
      </fieldset>
      {mobile && (
        <fieldset className={cn("flex flex-col gap-2", compact && "items-center")} disabled={disabled}>
          <legend className={cn("mb-2 text-[13px] text-muted-foreground", compact && "mx-auto text-center")}>How is the phone held?</legend>
          <div role="radiogroup" aria-label="Orientation" className="inline-flex rounded-md border border-border p-0.5">
            {ORIENTATIONS.map((o) => (
              <button
                key={o}
                type="button"
                role="radio"
                aria-checked={orientation === o}
                onClick={() => onChange({ targets, orientation: o })}
                className={cn(
                  "inline-flex min-h-8 items-center gap-1.5 rounded-[5px] px-3 text-[13px] transition-colors",
                  orientation === o ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                <OrientationGlyph orientation={o} />
                {ORIENTATION_LABELS[o]}
              </button>
            ))}
          </div>
        </fieldset>
      )}
      {mobile && !compact && (
        <p className="flex items-center gap-1.5 text-[13px] text-muted-foreground">
          <Monitor className="size-3.5" aria-hidden />
          Smith designs touch controls, keeps the HUD clear of notches and tunes it for phones.
        </p>
      )}
    </div>
  );
}

function OrientationGlyph({ orientation }: { orientation: Orientation }) {
  if (orientation === "both") {
    return (
      <span aria-hidden className="relative inline-block size-3.5">
        <span className="absolute top-0 left-1 h-3.5 w-2 rounded-[2px] border border-current" />
        <span className="absolute top-1 left-0 h-2 w-3.5 rounded-[2px] border border-current opacity-60" />
      </span>
    );
  }
  return (
    <span
      aria-hidden
      className={cn("inline-block rounded-[2px] border border-current", orientation === "portrait" ? "h-3.5 w-2" : "h-2 w-3.5")}
    />
  );
}
