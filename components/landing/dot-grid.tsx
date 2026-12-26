import type { CSSProperties } from "react";
import { cn } from "@/lib/utils";

type Fade = "radial" | "top" | "bottom" | "y" | "none";

const MASKS: Record<Fade, string | undefined> = {
  radial: "radial-gradient(ellipse 75% 65% at 50% 45%, #000 35%, transparent 100%)",
  top: "linear-gradient(to bottom, transparent, #000 30%)",
  bottom: "linear-gradient(to bottom, #000 60%, transparent)",
  y: "linear-gradient(to bottom, transparent, #000 12%, #000 88%, transparent)",
  none: undefined,
};

export function DotGrid({ gap = 22, fade = "radial", className }: { gap?: number; fade?: Fade; className?: string }) {
  const mask = MASKS[fade];
  const style = { "--dots-gap": `${gap}px`, maskImage: mask, WebkitMaskImage: mask } as CSSProperties;
  return <div aria-hidden className={cn("pointer-events-none absolute inset-0 bg-dots text-foreground", className)} style={style} />;
}

export function Glow({ className }: { className?: string }) {
  return (
    <div
      aria-hidden
      className={cn(
        "pointer-events-none absolute rounded-full bg-[radial-gradient(closest-side,color-mix(in_oklab,var(--ember)_22%,transparent),transparent)] blur-2xl",
        className,
      )}
    />
  );
}
