"use client";

import { DitherField } from "@/components/dither/dither-field";
import { DitherImage } from "@/components/dither/dither-image";
import type { SceneName } from "@/components/dither/scenes";
import { cn } from "@/lib/utils";

const SCENES: SceneName[] = ["horizon", "dawn", "sun", "clouds", "glow"];
const PALETTE = [
  "--color-night",
  "--color-ember-900",
  "--ember",
  "--color-ember-200",
];

export function GameCover({
  title,
  thumbnailUrl,
  seed,
  className,
}: {
  title: string;
  thumbnailUrl?: string | null;
  seed: number;
  className?: string;
}) {
  return (
    <div className={cn("dark relative overflow-hidden bg-night", className)}>
      {thumbnailUrl ? (
        <DitherImage
          src={thumbnailUrl}
          alt={`${title} screenshot`}
          pixel={2}
          palette={PALETTE}
          reveal
          className="absolute inset-0"
        />
      ) : (
        <div className="absolute inset-0" aria-hidden>
          <DitherField
            scene={SCENES[seed % SCENES.length]}
            seed={seed}
            pixel={3}
            palette={PALETTE}
          />
        </div>
      )}
    </div>
  );
}
