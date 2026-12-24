import { cn } from "@/lib/utils";

type SparkProps = {
  size?: number;
  twinkle?: boolean;
  className?: string;
  title?: string;
};

const CORE = "M2 2h3v3h-3z";
const ARMS = "M1 3h1v1h-1zM5 3h1v1h-1zM3 1h1v1h-1zM3 5h1v1h-1z";
const TIPS = "M0 3h1v1h-1zM6 3h1v1h-1zM3 0h1v1h-1zM3 6h1v1h-1z";

export function Spark({ size = 14, twinkle = false, className, title }: SparkProps) {
  return (
    <svg
      viewBox="0 0 7 7"
      width={size}
      height={size}
      shapeRendering="crispEdges"
      fill="currentColor"
      className={cn("shrink-0 text-ember", className)}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      <path d={CORE} />
      <path d={ARMS} className={twinkle ? "animate-pixel-blink [animation-delay:200ms]" : undefined} />
      <path d={TIPS} className={twinkle ? "animate-pixel-blink" : undefined} />
    </svg>
  );
}
