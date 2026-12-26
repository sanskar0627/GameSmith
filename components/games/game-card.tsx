"use client";

import Link from "next/link";
import {
  Clock,
  Code2,
  Copy,
  Globe,
  History,
  Link2,
  Lock,
  MoreHorizontal,
  PencilLine,
  Play,
  Share2,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { timeAgo } from "@/lib/format";
import type { GameCard as GameCardData } from "@/lib/games/types";
import { cn } from "@/lib/utils";
import { GameCover } from "./game-cover";
import { GameStatusChip } from "./game-status";

export type GameAction = "rename" | "duplicate" | "share" | "delete";

const VISIBILITY = {
  private: { icon: Lock, label: "Private" },
  link: { icon: Link2, label: "Anyone with the link" },
  public: { icon: Globe, label: "Public" },
} as const;

const overlayButton =
  "size-7 rounded-md bg-night/70 text-bone backdrop-blur-sm hover:bg-night/90 hover:text-bone aria-expanded:bg-night/90";

export function GameCard({
  game,
  onAction,
}: {
  game: GameCardData;
  onAction: (a: GameAction, game: GameCardData) => void;
}) {
  const vis = VISIBILITY[game.visibility] ?? VISIBILITY.private;
  const VisIcon = vis.icon;
  return (
    <article className="group relative flex h-full flex-col overflow-hidden rounded-xl border border-border bg-card transition-[border-color,box-shadow,translate] duration-200 ease-forge hover:-translate-y-0.5 hover:border-foreground/20 hover:shadow-float has-[a:focus-visible]:border-foreground/30">
      <Link
        href={`/g/${game.id}`}
        className="absolute inset-0 z-0 rounded-xl"
        aria-label={`Open ${game.title}`}
      />
      <div className="pointer-events-none relative aspect-[16/10] overflow-hidden border-b border-hairline">
        <GameCover
          title={game.title}
          thumbnailUrl={game.thumbnailUrl}
          seed={game.coverSeed}
          className="absolute inset-0 transition-transform duration-500 ease-forge group-hover:scale-[1.03]"
        />
        <div
          aria-hidden
          className="absolute inset-0 bg-linear-to-t from-night/70 via-night/10 to-transparent opacity-0 transition-opacity duration-200 group-hover:opacity-100"
        />
        <GameStatusChip status={game.status} version={game.version || undefined} className="absolute top-2.5 left-2.5" />
        <span
          aria-hidden
          className="absolute bottom-2.5 left-2.5 inline-flex h-7 translate-y-1 items-center gap-1.5 rounded-md bg-bone px-2.5 text-ui font-medium text-night opacity-0 transition-[opacity,translate] duration-200 ease-forge group-hover:translate-y-0 group-hover:opacity-100"
        >
          <Play className="size-3 fill-current" /> {game.status === "ready" ? "Open" : "Continue"}
        </span>
      </div>

      <div className="absolute top-2.5 right-2.5 z-10 flex items-center gap-1 opacity-100 transition-opacity md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100 md:has-aria-expanded:opacity-100">
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Share ${game.title}`}
                className={overlayButton}
                onClick={() => onAction("share", game)}
              />
            }
          >
            <Share2 className="size-3.5" />
          </TooltipTrigger>
          <TooltipContent>Share</TooltipContent>
        </Tooltip>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Actions for ${game.title}`}
                className={overlayButton}
              />
            }
          >
            <MoreHorizontal className="size-4" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-48">
            <DropdownMenuItem onClick={() => onAction("rename", game)}>
              <PencilLine /> Rename
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => onAction("duplicate", game)}>
              <Copy /> Duplicate
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => onAction("share", game)}>
              <Share2 /> Share
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem render={<Link href={`/g/${game.id}?panel=versions`} />}>
              <History /> Version history
            </DropdownMenuItem>
            <DropdownMenuItem render={<Link href={`/g/${game.id}/files`} />}>
              <Code2 /> Edit code
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onClick={() => onAction("delete", game)}>
              <Trash2 /> Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div className="pointer-events-none flex flex-1 flex-col gap-1 px-3.5 pt-3 pb-3">
        <h3 className="truncate text-sm font-medium">{game.title}</h3>
        <p className={cn("line-clamp-2 min-h-10 text-ui text-muted-foreground", !game.pitch && "italic opacity-70")}>
          {game.pitch || "No description yet."}
        </p>
        <div className="mt-auto flex items-center gap-2 pt-2 text-caption text-muted-foreground">
          {game.genre && (
            <span className="truncate rounded-sm border border-hairline bg-muted/60 px-1.5 capitalize">{game.genre}</span>
          )}
          <span className="inline-flex min-w-0 items-center gap-1">
            <Clock className="size-3 shrink-0" />
            <time dateTime={game.updatedAt} suppressHydrationWarning className="truncate">
              {timeAgo(game.updatedAt)}
            </time>
          </span>
          <span className="ml-auto inline-flex shrink-0 items-center" title={vis.label}>
            <VisIcon className="size-3" aria-hidden />
            <span className="sr-only">{vis.label}</span>
          </span>
        </div>
      </div>
    </article>
  );
}
