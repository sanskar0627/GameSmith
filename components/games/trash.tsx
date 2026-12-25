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
    <div className="mx-auto w-full max-w-6xl px-4 pt-8 pb-16 sm:px-8 3xl:max-w-[90rem]">
      <Link
        href="/games"
        className="-ml-1 mb-3 inline-flex items-center gap-1 rounded-sm px-1 text-ui text-muted-foreground transition-colors hover:text-foreground sm:hidden"
      >
        <ArrowLeft className="size-3.5" /> Your games
      </Link>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-display-md">Trash</h2>
          <p className="mt-1 max-w-md text-sm text-muted-foreground">
            Deleted games wait here for {TRASH_DAYS} days, then they’re deleted forever.
          </p>
        </div>
        {games.length > 0 && (
          <Button variant="outline" size="sm" onClick={() => setConfirm({ value: { kind: "all" }, open: true })}>
            Empty trash
          </Button>
        )}
      </div>

      {games.length > 0 ? (
        <>
          <ul className="mt-8 grid gap-x-5 gap-y-8 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 3xl:grid-cols-5">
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
        <div className="flex flex-col items-center px-4 py-20 text-center">
          <Spark size={21} className="text-muted-foreground" />
          <p className="mt-4 font-display text-display-sm">The trash is empty.</p>
          <p className="mt-1 text-sm text-muted-foreground">Games you delete wait here for {TRASH_DAYS} days.</p>
          <Link href="/games" className={cn(buttonVariants({ variant: "outline", size: "sm" }), "mt-5")}>
            Back to your games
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
  );
}

function TrashCard({ game, onRestore, onPurge }: { game: TrashedGame; onRestore: () => void; onPurge: () => void }) {
  return (
    <article className="group flex flex-col">
      <div className="relative aspect-[16/10] overflow-hidden rounded-xl ring-1 ring-border">
        <GameCover title={game.title} thumbnailUrl={game.thumbnailUrl} seed={game.coverSeed} className="absolute inset-0 opacity-60 saturate-50" />
      </div>
      <div className="flex items-center gap-2 pt-2">
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-sm font-medium">{game.title}</h3>
        </div>
        <div className="-mr-1.5 flex shrink-0 items-center gap-0.5">
          <Button variant="ghost" size="sm" onClick={onRestore} aria-label={`Restore ${game.title}`}>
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
      <p className="truncate text-ui text-muted-foreground" suppressHydrationWarning>
        Deleted <time dateTime={game.deletedAt}>{timeAgo(game.deletedAt)}</time> · {daysLeftLabel(game.deletedAt)}
      </p>
    </article>
  );
}
