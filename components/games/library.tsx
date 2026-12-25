"use client";

import { useMemo, useOptimistic, useState, useTransition } from "react";
import Link from "next/link";
import { ArrowDownWideNarrow, Plus, Search, X } from "lucide-react";
import { Spark } from "@/components/brand/spark";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import type { GameCard as GameCardData, GameStatus } from "@/lib/games/types";
import {
  deleteGameAction,
  duplicateGameAction,
  renameGameAction,
  restoreGameAction,
  setVisibilityAction,
} from "@/lib/server/games/actions";
import { cn } from "@/lib/utils";
import { GameCard, type GameAction } from "./game-card";
import { DeleteDialog, RenameDialog, ShareDialog } from "./game-dialogs";
import { STATUS_LABEL } from "./game-status";

type Filter = "all" | GameStatus;
type Sort = "updated" | "created" | "name";

const FILTERS: Filter[] = ["all", "ready", "building", "error", "draft"];
export const LIBRARY_PAGE_SIZE = 24;
const SORT_LABEL: Record<Sort, string> = {
  updated: "Last edited",
  created: "Newest",
  name: "Name",
};

type Change =
  | { kind: "patch"; id: string; patch: Partial<GameCardData> }
  | { kind: "remove"; id: string };

export function Library({ games: saved }: { games: GameCardData[] }) {
  const [games, apply] = useOptimistic(saved, (current: GameCardData[], change: Change) =>
    change.kind === "remove"
      ? current.filter((g) => g.id !== change.id)
      : current.map((g) => (g.id === change.id ? { ...g, ...change.patch } : g)),
  );
  const [, startTransition] = useTransition();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<Sort>("updated");
  const [limit, setLimit] = useState(LIBRARY_PAGE_SIZE);
  const [dialog, setDialog] = useState<{
    kind: "rename" | "delete" | "share";
    game: GameCardData;
    open: boolean;
  } | null>(null);

  const counts = useMemo(() => {
    const c: Record<Filter, number> = {
      all: games.length,
      ready: 0,
      building: 0,
      error: 0,
      draft: 0,
    };
    for (const g of games) c[g.status]++;
    return c;
  }, [games]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return games
      .filter((g) => filter === "all" || g.status === filter)
      .filter(
        (g) =>
          !q || `${g.title} ${g.pitch} ${g.genre}`.toLowerCase().includes(q),
      )
      .sort((a, b) =>
        sort === "name"
          ? a.title.localeCompare(b.title)
          : Date.parse(sort === "created" ? b.createdAt : b.updatedAt) -
            Date.parse(sort === "created" ? a.createdAt : a.updatedAt),
      );
  }, [games, query, filter, sort]);

  const failed = (error: string) => {
    toast.add({ type: "error", title: "Couldn’t save that", description: error });
  };

  const rename = (game: GameCardData, title: string) =>
    startTransition(async () => {
      apply({ kind: "patch", id: game.id, patch: { title } });
      const result = await renameGameAction(game.id, title);
      if (!result.ok) return failed(result.error);
      toast.add({ title: "Renamed", description: `Now called “${result.data.title}”.` });
    });

  const changeVisibility = (game: GameCardData, visibility: GameCardData["visibility"]) =>
    startTransition(async () => {
      apply({ kind: "patch", id: game.id, patch: { visibility } });
      const result = await setVisibilityAction(game.id, visibility);
      if (!result.ok) failed(result.error);
    });

  const restore = (game: GameCardData) =>
    startTransition(async () => {
      const result = await restoreGameAction(game.id);
      if (!result.ok) return failed(result.error);
      toast.add({ title: "Restored", description: `“${game.title}” is back.` });
    });

  const remove = (game: GameCardData) =>
    startTransition(async () => {
      apply({ kind: "remove", id: game.id });
      const result = await deleteGameAction(game.id);
      if (!result.ok) return failed(result.error);
      toast.add({
        title: "Game deleted",
        description: `“${game.title}” was removed from your library.`,
        actionProps: { children: "Undo", onClick: () => restore(game) },
      });
    });

  const duplicate = (game: GameCardData) =>
    startTransition(async () => {
      const result = await duplicateGameAction(game.id);
      if (!result.ok) return failed(result.error);
      toast.add({
        title: "Game duplicated",
        description: `“${result.data.title}” is private until you share it.`,
      });
    });

  const onAction = (action: GameAction, game: GameCardData) => {
    if (action === "duplicate") return duplicate(game);
    setDialog({ kind: action, game, open: true });
  };

  const close = () => setDialog((d) => (d ? { ...d, open: false } : d));

  return (
    <div className="mx-auto w-full max-w-6xl px-4 pt-8 pb-16 sm:px-8 3xl:max-w-[90rem]">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-display-md">Your games</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {counts.all} {counts.all === 1 ? "game" : "games"} · {counts.ready}{" "}
            live
          </p>
        </div>
        <Link href="/new" className={buttonVariants({ variant: "ember" })}>
          <Plus data-icon="inline-start" /> New game
        </Link>
      </div>

      <div className="mt-8 flex flex-wrap items-center gap-x-3 gap-y-3">
        <div className="relative min-w-0 flex-1 sm:w-64 sm:flex-none">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setLimit(LIBRARY_PAGE_SIZE);
            }}
            placeholder="Search games"
            aria-label="Search games"
            className="h-8 pl-8"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setLimit(LIBRARY_PAGE_SIZE);
              }}
              aria-label="Clear search"
              className="absolute top-1/2 right-1.5 grid size-6 -translate-y-1/2 place-items-center rounded-sm text-muted-foreground hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>
        <div
          role="group"
          aria-label="Filter by status"
          className="order-last -mx-1 flex w-full gap-1 overflow-x-auto px-1 max-sm:[mask-image:linear-gradient(to_right,black_calc(100%-1.5rem),transparent)] max-sm:pr-6 xl:order-none xl:w-auto"
        >
          {FILTERS.map((f) => (
            <button
              key={f}
              type="button"
              aria-pressed={filter === f}
              onClick={() => {
                setFilter(f);
                setLimit(LIBRARY_PAGE_SIZE);
              }}
              className={cn(
                "flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-ui transition-colors",
                filter === f
                  ? "bg-muted font-medium text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {f === "all" ? "All" : STATUS_LABEL[f]}
              <span className="text-caption text-muted-foreground tabular-nums">
                {counts[f]}
              </span>
            </button>
          ))}
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="sm"
                className="ml-auto shrink-0 text-muted-foreground"
              />
            }
          >
            <ArrowDownWideNarrow data-icon="inline-start" /> {SORT_LABEL[sort]}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-40">
            <DropdownMenuRadioGroup
              value={sort}
              onValueChange={(v) => setSort(v as Sort)}
            >
              {(Object.keys(SORT_LABEL) as Sort[]).map((s) => (
                <DropdownMenuRadioItem key={s} value={s}>
                  {SORT_LABEL[s]}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {visible.length > 0 ? (
        <>
          <ul className="mt-6 grid gap-x-5 gap-y-8 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 3xl:grid-cols-5">
            {visible.slice(0, limit).map((g) => (
              <li key={g.id}>
                <GameCard game={g} onAction={onAction} />
              </li>
            ))}
          </ul>
          {visible.length > limit && (
            <div className="mt-10 flex flex-col items-center gap-2">
              <p className="text-caption text-muted-foreground" aria-live="polite">
                Showing {limit} of {visible.length}
              </p>
              <Button variant="outline" size="sm" onClick={() => setLimit((l) => l + LIBRARY_PAGE_SIZE)}>
                Show {Math.min(LIBRARY_PAGE_SIZE, visible.length - limit)} more
              </Button>
            </div>
          )}
        </>
      ) : (
        <div className="flex flex-col items-center px-4 py-20 text-center">
          <Spark size={21} className="text-muted-foreground" />
          <p className="mt-4 font-display text-display-sm">No games match.</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Try another search or filter.
          </p>
          <Button
            variant="outline"
            size="sm"
            className="mt-5"
            onClick={() => {
              setQuery("");
              setFilter("all");
              setLimit(LIBRARY_PAGE_SIZE);
            }}
          >
            Clear filters
          </Button>
        </div>
      )}

      <RenameDialog
        open={dialog?.kind === "rename" && dialog.open}
        onOpenChange={(o) => !o && close()}
        title={dialog?.game.title ?? ""}
        onRename={(title) => {
          if (dialog) rename(dialog.game, title);
          close();
        }}
      />
      <DeleteDialog
        open={dialog?.kind === "delete" && dialog.open}
        onOpenChange={(o) => !o && close()}
        title={dialog?.game.title ?? ""}
        onDelete={() => {
          if (dialog) remove(dialog.game);
          close();
        }}
      />
      {dialog?.kind === "share" && dialog.open && (
        <ShareDialog
          open
          onOpenChange={(o) => !o && close()}
          gameId={dialog.game.id}
          title={dialog.game.title}
          visibility={
            games.find((g) => g.id === dialog.game.id)?.visibility ?? "private"
          }
          onVisibilityChange={(v) => changeVisibility(dialog.game, v)}
        />
      )}
    </div>
  );
}
