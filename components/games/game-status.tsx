import { TriangleAlert } from "lucide-react";
import { PixelLoader } from "@/components/brand/pixel-loader";
import type { GameStatus } from "@/lib/games/types";
import { cn } from "@/lib/utils";

export const STATUS_LABEL: Record<GameStatus, string> = {
  ready: "Live",
  building: "Building",
  error: "Needs fix",
  draft: "Draft",
};

export function GameStatusChip({
  status,
  version,
  className,
}: {
  status: GameStatus;
  version?: number;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-6 items-center gap-1.5 rounded-sm bg-night/80 px-2 text-caption font-medium text-bone backdrop-blur-sm",
        status === "error" && "text-[#f2a49f]",
        className,
      )}
    >
      {status === "ready" && (
        <span className="size-1.5 rounded-[1px] bg-ember" />
      )}
      {status === "building" && <PixelLoader size="sm" label="Building" />}
      {status === "error" && <TriangleAlert className="size-3" />}
      {status === "draft" && (
        <span className="size-1.5 rounded-[1px] border border-current" />
      )}
      {STATUS_LABEL[status]}
      {version ? <span className="font-normal text-bone-400">v{version}</span> : null}
    </span>
  );
}
