"use client";

import { useCallback, useEffect, useOptimistic, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowDownWideNarrow, Plus, Search, X } from "lucide-react";
import { Spark } from "@/components/brand/spark";
import { PixelLoader } from "@/components/brand/pixel-loader";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import { toast } from "@/components/ui/toast";
import {
  LIBRARY_FILTERS,
  LIBRARY_QUERY_MAX,
  libraryQueryString,
  type LibraryCounts,
  type LibraryPage,
  type LibraryQuery,
  type LibrarySort,
} from "@/lib/games/library";
import { TRASH_DAYS } from "@/lib/games/trash";
import type { GameCard as GameCardData } from "@/lib/games/types";
import {
  deleteGameAction,
  duplicateGameAction,
  loadLibraryPageAction,
  renameGameAction,
  restoreGameAction,
  setVisibilityAction,
} from "@/lib/server/games/actions";
import { cn } from "@/lib/utils";
import { GameCard, type GameAction } from "./game-card";
import { DeleteDialog, RenameDialog, ShareDialog } from "./game-dialogs";
import { STATUS_LABEL } from "./game-status";

const SORT_LABEL: Record<LibrarySort, string> = {
  updated: "Last edited",
  created: "Newest",
  name: "Name",
};

const SEARCH_DELAY_MS = 250;

type Change =
  | { kind: "patch"; id: string; patch: Partial<GameCardData> }
  | { kind: "remove"; id: string };

const applyChange = (current: GameCardData[], change: Change) =>
  change.kind === "remove"
    ? current.filter((g) => g.id !== change.id)
    : current.map((g) => (g.id === change.id ? { ...g, ...change.patch } : g));

function uniqueById(list: GameCardData[]): GameCardData[] {
  const seen = new Set<string>();
  return list.filter((g) => (seen.has(g.id) ? false : (seen.add(g.id), true)));
}

export function Library({ query, counts, page, trashed = 0 }: { query: LibraryQuery; counts: LibraryCounts; page: LibraryPage; trashed?: number }) {
  const router = useRouter();
  const [navigating, startNavigation] = useTransition();
  const [shown, showQuery] = useOptimistic(query);
  const [text, setText] = useState(query.q);
  const [lastQ, setLastQ] = useState(query.q);
  const [requestedQ, setRequestedQ] = useState(query.q);
  if (query.q !== lastQ) {
    setLastQ(query.q);
    if (query.q !== requestedQ) {
      setRequestedQ(query.q);
      setText(query.q);
    }
  }

  const navigate = useCallback(
    (next: LibraryQuery) =>
      startNavigation(() => {
        setRequestedQ(next.q);
        showQuery(next);
        router.replace(`/games${libraryQueryString(next)}`, { scroll: false });
      }),
    [router, showQuery],
  );

  useEffect(() => {
    const q = text.replace(/\s+/g, " ").trim();
    if (q === query.q) return;
    const timer = setTimeout(() => navigate({ ...query, q }), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [text, query, navigate]);

  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      e.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const clear = () => {
    setText("");
    navigate({ ...query, q: "", status: "all" });
  };

  const stats = [
    { label: "Games", value: counts.all },
    { label: "Live", value: counts.ready },
    { label: "Building", value: counts.building },
    { label: "In Trash", value: trashed, href: "/games/trash" },
  ];

  return (
    <div className="relative">
      <div
        aria-hidden
        className="bg-dots pointer-events-none absolute inset-x-0 top-0 h-72 text-foreground [--dots-gap:16px] [mask-image:linear-gradient(to_bottom,#000_20%,transparent)]"
      />
    <div className="relative mx-auto w-full max-w-6xl px-4 pt-10 pb-16 sm:px-8 3xl:max-w-[90rem]">
      <div className="flex flex-wrap items-end justify-between gap-6">
        <div>
          <span className="label-pixel inline-flex items-center gap-2 text-muted-foreground">
            <Spark size={9} /> Library
          </span>
          <h2 className="mt-2 font-display text-display-md">Your games</h2>
          <dl className="mt-4 flex flex-wrap items-stretch gap-2">
            {stats.map((s) => {
              const body = (
                <>
                  <dt className="text-caption text-muted-foreground">{s.label}</dt>
                  <dd className="font-pixel text-base leading-none tabular-nums">{s.value}</dd>
                </>
              );
              const cls =
                "flex min-w-20 flex-col gap-1.5 rounded-lg border border-hairline bg-card/80 px-3 py-2 backdrop-blur-sm";
              return s.href ? (
                <Link key={s.label} href={s.href} className={cn(cls, "transition-colors hover:border-foreground/20")}>
                  {body}
                </Link>
              ) : (
                <div key={s.label} className={cls}>
                  {body}
                </div>
              );
            })}
          </dl>
        </div>
        <Link href="/new" className={buttonVariants({ variant: "ember" })}>
          <Plus data-icon="inline-start" /> New game
        </Link>
      </div>

      <div className="sticky top-12 z-10 -mx-4 mt-8 flex flex-wrap items-center gap-x-3 gap-y-3 border-b border-hairline bg-background/85 px-4 py-3 backdrop-blur sm:-mx-8 sm:px-8">
        <div className="relative min-w-0 flex-1 sm:w-72 sm:flex-none">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            ref={searchRef}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && text) {
                e.preventDefault();
                setText("");
              }
            }}
            maxLength={LIBRARY_QUERY_MAX}
            placeholder="Search games"
            aria-label="Search games"
            aria-keyshortcuts="/"
            className="h-8 bg-card pr-8 pl-8"
          />
          {text ? (
            <button
              type="button"
              onClick={() => {
                setText("");
                navigate({ ...query, q: "" });
              }}
              aria-label="Clear search"
              className="absolute top-1/2 right-1.5 grid size-6 -translate-y-1/2 place-items-center rounded-sm text-muted-foreground hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          ) : (
            <Kbd className="absolute top-1/2 right-2 hidden -translate-y-1/2 sm:inline-flex">/</Kbd>
          )}
        </div>
        <div
          role="group"
          aria-label="Filter by status"
          className="order-last -mx-1 flex w-full gap-1 overflow-x-auto px-1 max-sm:[mask-image:linear-gradient(to_right,black_calc(100%-1.5rem),transparent)] max-sm:pr-6 xl:order-none xl:mx-0 xl:w-auto xl:rounded-lg xl:border xl:border-hairline xl:bg-muted/50 xl:p-0.5"
        >
          {LIBRARY_FILTERS.map((f) => (
            <button
              key={f}
              type="button"
              aria-pressed={shown.status === f}
              onClick={() => navigate({ ...query, q: text.replace(/\s+/g, " ").trim(), status: f })}
              className={cn(
                "flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-ui transition-colors",
                shown.status === f
                  ? "bg-card font-medium text-foreground shadow-xs ring-1 ring-border"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {f === "all" ? "All" : STATUS_LABEL[f]}
              <span className={cn("font-pixel text-[11px] tabular-nums", shown.status === f ? "text-ember-text" : "text-muted-foreground")}>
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
            <ArrowDownWideNarrow data-icon="inline-start" /> {SORT_LABEL[shown.sort]}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-40">
            <DropdownMenuRadioGroup
              value={shown.sort}
              onValueChange={(v) => navigate({ ...query, q: text.replace(/\s+/g, " ").trim(), sort: v as LibrarySort })}
            >
              {(Object.keys(SORT_LABEL) as LibrarySort[]).map((s) => (
                <DropdownMenuRadioItem key={s} value={s} closeOnClick>
                  {SORT_LABEL[s]}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <LibraryResults
        key={libraryQueryString(query)}
        query={query}
        page={page}
        total={query.q ? null : counts[query.status]}
        pending={navigating}
        onClear={clear}
      />
    </div>
    </div>
  );
}

function LibraryResults({
  query,
  page,
  total,
  pending,
  onClear,
}: {
  query: LibraryQuery;
  page: LibraryPage;
  total: number | null;
  pending: boolean;
  onClear: () => void;
}) {
  const [extra, setExtra] = useState<GameCardData[]>([]);
  const [cursor, setCursor] = useState(page.nextCursor);
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [games, apply] = useOptimistic(uniqueById([...page.games, ...extra]), applyChange);
  const [, startTransition] = useTransition();
  const sentinel = useRef<HTMLDivElement>(null);
  const [dialog, setDialog] = useState<{
    kind: "rename" | "delete" | "share";
    game: GameCardData;
    open: boolean;
  } | null>(null);

  const loadMore = useCallback(async () => {
    if (!cursor || loading) return;
    setLoading(true);
    setLoadFailed(false);
    const result = await loadLibraryPageAction(query, cursor);
    setLoading(false);
    if (!result.ok) {
      setLoadFailed(true);
      return;
    }
    setExtra((list) => [...list, ...result.data.games]);
    setCursor(result.data.nextCursor);
  }, [cursor, loading, query]);

  useEffect(() => {
    const node = sentinel.current;
    if (!node || !cursor || loadFailed) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) void loadMore();
    }, { rootMargin: "600px 0px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, [cursor, loadFailed, loadMore]);

  const commit = (change: Change) => setExtra((list) => applyChange(list, change));
  const failed = (error: string) => {
    toast.add({ type: "error", title: "Couldn’t save that", description: error });
  };

  const rename = (game: GameCardData, title: string) =>
    startTransition(async () => {
      apply({ kind: "patch", id: game.id, patch: { title } });
      const result = await renameGameAction(game.id, title);
      if (!result.ok) return failed(result.error);
      commit({ kind: "patch", id: game.id, patch: { title: result.data.title } });
      toast.add({ title: "Renamed", description: `Now called “${result.data.title}”.` });
    });

  const changeVisibility = (game: GameCardData, visibility: GameCardData["visibility"]) =>
    startTransition(async () => {
      apply({ kind: "patch", id: game.id, patch: { visibility } });
      const result = await setVisibilityAction(game.id, visibility);
      if (!result.ok) return failed(result.error);
      commit({ kind: "patch", id: game.id, patch: { visibility } });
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
      commit({ kind: "remove", id: game.id });
      toast.add({
        title: "Moved to Trash",
        description: `“${game.title}” stays there for ${TRASH_DAYS} days.`,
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
    <>
      {games.length > 0 ? (
        <>
          <ul
            aria-busy={pending || undefined}
            className={cn("mt-6 grid gap-5 transition-opacity sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 3xl:grid-cols-5", pending && "opacity-60")}
          >
            {!query.q && query.status === "all" && (
              <li>
                <Link
                  href="/new"
                  className="group relative flex h-full min-h-56 flex-col items-center justify-center gap-3 overflow-hidden rounded-xl border border-dashed border-border bg-card/40 p-6 text-center transition-colors hover:border-ember/60 hover:bg-card"
                >
                  <span aria-hidden className="bg-dots pointer-events-none absolute inset-0 text-foreground opacity-70 [--dots-gap:12px] [mask-image:radial-gradient(ellipse_at_center,#000,transparent_75%)]" />
                  <span className="relative grid size-11 place-items-center rounded-lg border border-border bg-background text-ember-text shadow-xs transition-transform duration-200 ease-forge group-hover:-translate-y-0.5 group-hover:border-ember/50">
                    <Plus className="size-5" />
                  </span>
                  <span className="relative">
                    <span className="block font-display text-xl">Forge a new game</span>
                    <span className="mt-0.5 block text-ui text-muted-foreground">One sentence is enough.</span>
                  </span>
                </Link>
              </li>
            )}
            {games.map((g) => (
              <li key={g.id}>
                <GameCard game={g} onAction={onAction} />
              </li>
            ))}
          </ul>
          {cursor && (
            <div ref={sentinel} className="mt-8 flex flex-col items-center gap-3 text-center">
              {total !== null && (
                <p className="text-ui text-muted-foreground tabular-nums">
                  Showing {Math.min(games.length, total)} of {total}
                </p>
              )}
              {loading ? (
                <PixelLoader size="sm" label="Loading more games" />
              ) : (
                <Button variant="outline" size="sm" onClick={() => void loadMore()}>
                  {loadFailed ? "Try again" : "Load more"}
                </Button>
              )}
              {loadFailed && <p role="alert" className="text-ui text-destructive">Couldn’t load more games.</p>}
            </div>
          )}
        </>
      ) : (
        <div className="relative mt-6 flex flex-col items-center overflow-hidden rounded-xl border border-dashed border-border px-4 py-20 text-center">
          <span aria-hidden className="bg-dots-fade pointer-events-none absolute inset-0 text-foreground [--dots-gap:14px]" />
          <span className="relative grid size-11 place-items-center rounded-lg border border-border bg-card">
            <Search className="size-5 text-muted-foreground" />
          </span>
          <p className="relative mt-4 font-display text-display-sm">No games match.</p>
          <p className="relative mt-1 text-sm text-muted-foreground">
            {query.q ? <>Nothing called &ldquo;{query.q}&rdquo; here. Try another search or filter.</> : "Try another search or filter."}
          </p>
          <Button
            variant="outline"
            size="sm"
            className="relative mt-5"
            onClick={onClear}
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
    </>
  );
}
