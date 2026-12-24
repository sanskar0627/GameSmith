"use client";

import { AudioLines, Box, Check, Grid3x3, Music, Shapes, Sunrise, TriangleAlert } from "lucide-react";
import { PixelLoader } from "@/components/brand/pixel-loader";
import { formatUsd } from "@/lib/ai/cost";
import type { AssetPart } from "@/lib/workspace/types";
import { cn } from "@/lib/utils";

const ICONS = { model: Box, texture: Grid3x3, skybox: Sunrise, icon: Shapes, sfx: AudioLines, music: Music } as const;
const LABELS = { model: "3D model", texture: "Texture", skybox: "Skybox", icon: "Icon", sfx: "Sound effect", music: "Music loop" } as const;
const STEPS = { queued: "Starting", generating: "Generating", processing: "Optimizing" } as const;

/** `generate_asset` in the chat: what Smith is making and what it costs, shown before Fal is called. */
export function AssetBlock({ part }: { part: AssetPart }) {
  const Icon = ICONS[part.kind];
  const price =
    part.estimate.paidWith === "byok"
      ? `${formatUsd(part.estimate.costMicroUsd)} on your Fal key`
      : `${part.estimate.sparks.toLocaleString("en-US")} sparks`;
  const charged =
    part.state === "error"
      ? part.charged
        ? `${part.charged.toLocaleString("en-US")} sparks charged`
        : "Not charged"
      : part.state === "done" && part.estimate.paidWith === "credits"
        ? `${(part.charged ?? part.estimate.sparks).toLocaleString("en-US")} sparks`
        : price;
  return (
    <div
      className={cn(
        "flex items-start gap-3 rounded-lg border p-3",
        part.state === "error" ? "border-destructive/30 bg-destructive/5" : "border-hairline bg-surface/60",
      )}
    >
      <span className="grid size-8 shrink-0 place-items-center rounded-sm bg-muted">
        <Icon className="size-4 text-muted-foreground" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2 text-sm">
          <span className="label-pixel text-ember-text">{LABELS[part.kind]}</span>
          <span className="truncate font-medium">{part.name}</span>
        </p>
        <p className="mt-0.5 line-clamp-2 text-[12px] text-muted-foreground italic">&ldquo;{part.prompt}&rdquo;</p>
        {part.state === "done" && part.path && (
          <p className="mt-1 truncate font-mono text-[11px] text-muted-foreground">
            {part.path.replace(/^public/, "")}
            {part.facts?.length ? ` · ${part.facts.join(" · ")}` : ""}
          </p>
        )}
        {part.state === "error" && part.error && <p className="mt-1 text-[12px] text-destructive">{part.error}</p>}
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1 text-[12px] text-muted-foreground">
        {part.state === "running" ? (
          <span className="flex items-center gap-1.5">
            <PixelLoader size="sm" label={STEPS[part.step ?? "queued"]} />
            {STEPS[part.step ?? "queued"]}
          </span>
        ) : part.state === "done" ? (
          <Check className="size-4 text-foreground" aria-label="Done" />
        ) : (
          <TriangleAlert className="size-4 text-destructive" aria-label="Failed" />
        )}
        <span>{part.state === "running" ? `About ${price}` : charged}</span>
      </div>
    </div>
  );
}
