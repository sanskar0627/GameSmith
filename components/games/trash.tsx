"use client";

import { useOptimistic, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, MoreHorizontal, RotateCcw, Trash2 } from "lucide-react";
import { Spark } from "@/components/brand/spark";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "@/components/ui/toast";
import { timeAgo } from "@/lib/format";
import { daysLeftLabel, TRASH_DAYS, type TrashedGame } from "@/lib/games/trash";
import { emptyTrashAction, purgeGameAction, restoreGameAction } from "@/lib/server/games/actions";
import { cn } from "@/lib/utils";
import { GameCover } from "./game-cover";

type Confirm = { kind: "one"; game: TrashedGame } | { kind: "all" };

export function TrashView({ games: initial, capped }: { games: TrashedGame[]; capped: boolean }) {
  const [games, removeOptimistic] = useOptimistic(initial, (list: TrashedGame[], ids: string[]) =>
    list.filter((g) => !ids.includes(g.id)),
  );
  const [confirm, setConfirm] = useState<{ value: Confirm; open: boolean } | null>(null);
  const [, startTransition] = useTransition();
  const router = useRouter();

  const failed = (title: string, error: string) => {
    toast.add({ type: "error", title, description: error });
  };

  const restore = (game: TrashedGame) =>
    startTransition(async () => {
      removeOptimistic([game.id]);
      const result = await restoreGameAction(game.id);
      if (!result.ok) return failed("Couldn’t restore that game", result.error);
      toast.add({
        title: "Restored",
        description: `“${game.title}” is back in your library.`,
        actionProps: { children: "Open", onClick: () => router.push(`/g/${game.id}`) },
      });
    });

  const purge = (game: TrashedGame) =>
    startTransition(async () => {
      removeOptimistic([game.id]);
      const result = await purgeGameAction(game.id);
      if (!result.ok) return failed("Couldn’t delete that game", result.error);
      toast.add({ title: "Deleted forever", description: `“${game.title}” is gone.` });
    });

  const empty = () =>
    startTransition(async () => {
      removeOptimistic(games.map((g) => g.id));
      const result = await emptyTrashAction();
      if (!result.ok) return failed("Couldn’t empty the trash", result.error);
      toast.add({
        title: "Trash emptied",
        description: result.data.deleted === 1 ? "1 game was deleted forever." : `${result.data.deleted} games were deleted forever.`,
      });
    });

  const close = () => setConfirm((c) => (c ? { ...c, open: false } : c));
  const shown = confirm?.value;

  return (
    <div className="relative">
      <div
        aria-hidden
        className="bg-dots pointer-events-none absolute inset-x-0 top-0 h-64 text-foreground [--dots-gap:16px] [mask-image:linear-gradient(to_bottom,#000_20%,transparent)]"
      />
    <div className="relative mx-auto w-full max-w-6xl px-4 pt-10 pb-16 sm:px-8 3xl:max-w-[90rem]">
      <Link
        href="/games"
        className="-ml-1 mb-3 inline-flex items-center gap-1 rounded-sm px-1 text-ui text-muted-foreground transition-colors hover:text-foreground sm:hidden"
      >
        <ArrowLeft className="size-3.5" /> Your games
      </Link>
      <div className="flex flex-wrap items-end justify-between gap-6">
        <div>
          <span className="label-pixel inline-flex items-center gap-2 text-muted-foreground">
            <Trash2 className="size-3" /> Trash
          </span>
          <h2 className="mt-2 font-display text-display-md">Recently deleted</h2>
          <p className="mt-2 max-w-md text-sm text-muted-foreground">
            Deleted games wait here for {TRASH_DAYS} days, then they’re deleted forever.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {games.length > 0 && (
            <span className="rounded-lg border border-hairline bg-card/80 px-3 py-1.5 text-caption text-muted-foreground backdrop-blur-sm">
              <span className="font-pixel text-sm text-foreground tabular-nums">{games.length}</span>{" "}
              {games.length === 1 ? "game" : "games"}
            </span>
          )}
          {games.length > 0 && (
            <Button variant="outline" size="sm" onClick={() => setConfirm({ value: { kind: "all" }, open: true })}>
              <Trash2 data-icon="inline-start" /> Empty trash
            </Button>
          )}
        </div>
      </div>

      {games.length > 0 ? (
        <>
          <ul className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 3xl:grid-cols-5">
            {games.map((g) => (
              <li key={g.id}>
                <TrashCard
                  game={g}
                  onRestore={() => restore(g)}
                  onPurge={() => setConfirm({ value: { kind: "one", game: g }, open: true })}
                />
              </li>
            ))}
          </ul>
          {capped && (
            <p className="mt-8 text-center text-ui text-muted-foreground">
              Showing the {games.length} most recently deleted games.
            </p>
          )}
        </>
      ) : (
        <div className="relative mt-8 flex flex-col items-center overflow-hidden rounded-xl border border-dashed border-border px-4 py-20 text-center">
          <span aria-hidden className="bg-dots-fade pointer-events-none absolute inset-0 text-foreground [--dots-gap:14px]" />
          <span className="relative grid size-11 place-items-center rounded-lg border border-border bg-card">
            <Spark size={14} className="text-muted-foreground" />
          </span>
          <p className="relative mt-4 font-display text-display-sm">The trash is empty.</p>
          <p className="relative mt-1 text-sm text-muted-foreground">Games you delete wait here for {TRASH_DAYS} days.</p>
          <Link href="/games" className={cn(buttonVariants({ variant: "outline", size: "sm" }), "relative mt-5")}>
            <ArrowLeft data-icon="inline-start" /> Back to your games
          </Link>
        </div>
      )}

      <AlertDialog open={Boolean(confirm?.open)} onOpenChange={(o) => !o && close()}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {shown?.kind === "one" ? <>Delete &ldquo;{shown.game.title}&rdquo; forever?</> : "Empty the trash?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {shown?.kind === "one"
                ? "Its versions, files, chat and player stats are erased. This can’t be undone."
                : `${games.length === 1 ? "1 game" : `${games.length} games`} and everything in them are erased. This can’t be undone.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button
              variant="destructive"
              onClick={() => {
                if (shown?.kind === "one") purge(shown.game);
                else if (shown?.kind === "all") empty();
                close();
              }}
            >
              {shown?.kind === "all" ? "Empty trash" : "Delete forever"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
    </div>
  );
}

function TrashCard({ game, onRestore, onPurge }: { game: TrashedGame; onRestore: () => void; onPurge: () => void }) {
  return (
    <article className="group flex h-full flex-col overflow-hidden rounded-xl border border-border bg-card transition-colors hover:border-foreground/20">
      <div className="relative aspect-[16/10] overflow-hidden border-b border-hairline">
        <GameCover title={game.title} thumbnailUrl={game.thumbnailUrl} seed={game.coverSeed} className="absolute inset-0 opacity-50 grayscale-[60%] transition-[opacity,filter] duration-200 group-hover:opacity-80 group-hover:grayscale-0" />
        <span className="absolute top-2.5 left-2.5 inline-block h-6 rounded-sm bg-night/80 px-2 leading-6 first-letter:uppercase text-caption font-medium text-bone backdrop-blur-sm" suppressHydrationWarning>
          {daysLeftLabel(game.deletedAt)}
        </span>
      </div>
      <div className="flex flex-1 flex-col gap-1 px-3.5 pt-3 pb-3">
        <h3 className="truncate text-sm font-medium">{game.title}</h3>
        <p className="truncate text-caption text-muted-foreground" suppressHydrationWarning>
          Deleted <time dateTime={game.deletedAt}>{timeAgo(game.deletedAt)}</time>
        </p>
        <div className="mt-auto flex items-center gap-1 pt-2">
          <Button variant="outline" size="sm" onClick={onRestore} aria-label={`Restore ${game.title}`} className="flex-1">
            <RotateCcw data-icon="inline-start" /> Restore
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button variant="ghost" size="icon-sm" aria-label={`More for ${game.title}`} className="text-muted-foreground" />
              }
            >
              <MoreHorizontal />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-44">
              <DropdownMenuItem variant="destructive" onClick={onPurge}>
                <Trash2 /> Delete forever
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </article>
  );
}
