"use client";

import Link from "next/link";
import {
  Code2,
  Copy,
  History,
  MoreHorizontal,
  PencilLine,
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
import { timeAgo } from "@/lib/format";
import type { GameCard as GameCardData } from "@/lib/games/types";
import { GameCover } from "./game-cover";
import { GameStatusChip } from "./game-status";

export type GameAction = "rename" | "duplicate" | "share" | "delete";

export function GameCard({
  game,
  onAction,
}: {
  game: GameCardData;
  onAction: (a: GameAction, game: GameCardData) => void;
}) {
  return (
    <article className="group relative flex flex-col">
      <Link
        href={`/g/${game.id}`}
        className="absolute inset-0 z-0 rounded-xl"
        aria-label={`Open ${game.title}`}
      />
      <div className="pointer-events-none relative aspect-[16/10] overflow-hidden rounded-xl ring-1 ring-border transition-[box-shadow,translate] duration-200 ease-forge group-hover:-translate-y-0.5 group-hover:shadow-float">
        <GameCover
          title={game.title}
          thumbnailUrl={game.thumbnailUrl}
          seed={game.coverSeed}
          className="absolute inset-0"
        />
        {game.status !== "ready" && (
          <GameStatusChip status={game.status} className="absolute top-2.5 left-2.5" />
        )}
      </div>
      <div className="flex items-start gap-2 pt-3">
        <div className="pointer-events-none min-w-0 flex-1">
          <h3 className="truncate text-sm font-medium">{game.title}</h3>
          <p className="mt-0.5 line-clamp-1 text-ui text-muted-foreground">
            {game.pitch}
          </p>
          <p className="mt-1 text-caption text-muted-foreground/80">
            {game.genre && <span className="capitalize">{game.genre} · </span>}
            {game.version ? <>v{game.version} · </> : null}
            <time dateTime={game.updatedAt} suppressHydrationWarning>
              {timeAgo(game.updatedAt)}
            </time>
          </p>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Actions for ${game.title}`}
                className="relative z-10 -mt-1 -mr-1.5 text-muted-foreground opacity-100 transition-opacity md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100 md:aria-expanded:opacity-100"
              />
            }
          >
            <MoreHorizontal />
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
            <DropdownMenuItem
              render={<Link href={`/g/${game.id}?panel=versions`} />}
            >
              <History /> Version history
            </DropdownMenuItem>
            <DropdownMenuItem render={<Link href={`/g/${game.id}/files`} />}>
              <Code2 /> Edit code
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant="destructive"
              onClick={() => onAction("delete", game)}
            >
              <Trash2 /> Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </article>
  );
}
