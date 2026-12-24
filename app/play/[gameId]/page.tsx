import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { auth } from "@clerk/nextjs/server";
import { cache } from "react";
import { Wordmark } from "@/components/brand/wordmark";
import { MadeBy } from "@/components/brand/made-by";
import { Spark } from "@/components/brand/spark";
import { CopyLinkButton } from "@/components/games/copy-link-button";
import { buttonVariants } from "@/components/ui/button";
import { timeAgo } from "@/lib/format";
import { getShowcaseGame } from "@/lib/games/mock";
import type { GameVisibility } from "@/lib/games/types";
import { playableGame } from "@/lib/server/games/publish";

type Props = { params: Promise<{ gameId: string }> };

type View = {
  id: string;
  title: string;
  pitch: string;
  visibility: GameVisibility;
  isOwner: boolean;
  build: { src: string; version: number | null; publishedAt: string | null } | null;
};

/**
 * Who may play: anyone for a link-shared or public game, the owner for a
 * private one, nobody for a deleted one. Every denial is a 404 so private
 * games stay invisible. Landing-page showcase games resolve by slug.
 *
 * The game is the latest PUBLISHED build, served as static files from build
 * storage (see lib/server/games/publish.ts). No sandbox has to be running.
 */
const loadView = cache(async (gameId: string): Promise<View | null> => {
  const showcase = getShowcaseGame(gameId);
  if (showcase) {
    return {
      id: gameId,
      title: showcase.title,
      pitch: showcase.pitch,
      visibility: "public",
      isOwner: false,
      build: { src: "/preview-demo.html", version: null, publishedAt: null },
    };
  }
  const { userId } = await auth();
  return playableGame(gameId, userId ?? null);
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const game = await loadView((await params).gameId);
  if (!game) return { title: "Game not found", robots: { index: false } };
  return {
    title: `${game.title} · Play`,
    description: game.pitch,
    openGraph: { title: game.title, description: game.pitch },
    // Only public games belong in search results.
    robots: game.visibility === "public" && game.build ? undefined : { index: false, follow: false },
  };
}

/** Public play page. Players see the game, never the chat or the source. */
export default async function PlayPage({ params }: Props) {
  const game = await loadView((await params).gameId);
  if (!game) notFound();
  const shareable = game.visibility !== "private" && game.build;

  return (
    <main id="main" className="dark flex h-dvh flex-col bg-background text-foreground">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-hairline px-3 sm:px-4">
        <Link href="/" aria-label="GameSmith home" className="shrink-0 rounded-sm">
          <Wordmark height={15} />
        </Link>
        <span className="h-4 w-px bg-border" aria-hidden />
        <h1 className="min-w-0 truncate text-sm font-medium">{game.title}</h1>
        {game.build?.version != null && game.build.publishedAt && (
          <span className="label-pixel hidden shrink-0 items-center gap-1.5 rounded-sm border border-border px-1.5 py-1 text-muted-foreground md:flex">
            <span className="size-1.5 rounded-[1px] bg-ember" aria-hidden />
            {game.build.version > 0 ? `v${game.build.version}` : "Build"} ·{" "}
            <time dateTime={game.build.publishedAt} suppressHydrationWarning>
              {timeAgo(game.build.publishedAt)}
            </time>
          </span>
        )}
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {shareable && <CopyLinkButton path={`/play/${game.id}`} label="Share" />}
          {game.isOwner ? (
            <Link href={`/g/${game.id}`} className={buttonVariants({ variant: "ember", size: "sm" })}>
              Open workspace
            </Link>
          ) : (
            <Link href="/sign-up" className={buttonVariants({ variant: "ember", size: "sm" })}>
              Make your own
            </Link>
          )}
        </div>
      </header>
      {game.isOwner && game.visibility === "private" && game.build && (
        <p className="shrink-0 border-b border-hairline px-4 py-1.5 text-center text-[13px] text-muted-foreground">
          Only you can see this. Change who can play from Share in the workspace.
        </p>
      )}
      <div className="min-h-0 flex-1 p-2 sm:p-3">
        {game.build ? (
          <iframe
            src={game.build.src}
            title={`${game.title}, playable`}
            // No allow-same-origin: the game gets an opaque origin and can never
            // read GameSmith cookies or storage. The content route enforces the
            // same with a CSP sandbox, even if the file is opened directly.
            sandbox="allow-scripts allow-pointer-lock"
            allow="fullscreen; gamepad; autoplay"
            referrerPolicy="no-referrer"
            className="size-full rounded-xl border-0 bg-night ring-1 ring-border"
          />
        ) : (
          <div className="flex size-full flex-col items-center justify-center rounded-xl px-6 text-center ring-1 ring-border">
            <Spark size={21} className="text-muted-foreground" />
            <p className="mt-4 font-display text-display-sm">Not ready to play yet.</p>
            <p className="mt-1 max-w-xs text-sm text-muted-foreground">
              {game.isOwner
                ? "Publish it from Share in the workspace, and it plays here for anyone you share it with."
                : "This game hasn’t been published. Check back once its maker ships a build."}
            </p>
            {game.isOwner && (
              <Link href={`/g/${game.id}?panel=share`} className={buttonVariants({ variant: "outline", size: "sm", className: "mt-4" })}>
                Go to the workspace
              </Link>
            )}
          </div>
        )}
      </div>
      <footer className="shrink-0 border-t border-hairline px-3 py-2 sm:px-4">
        <MadeBy layout="row" className="text-xs" />
      </footer>
    </main>
  );
}
