import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { auth } from "@clerk/nextjs/server";
import { cache } from "react";
import { Wordmark } from "@/components/brand/wordmark";
import { MadeBy } from "@/components/brand/made-by";
import { Spark } from "@/components/brand/spark";
import { CopyLinkButton } from "@/components/games/copy-link-button";
import { PlayFrame } from "@/components/play/play-frame";
import { buttonVariants } from "@/components/ui/button";
import { timeAgo } from "@/lib/format";
import { getShowcaseGame } from "@/lib/games/mock";
import type { GameVisibility } from "@/lib/games/types";
import { JsonLd } from "@/lib/seo/json-ld";
import { clip, OPEN_GRAPH_IMAGE, pageMetadata, SITE_NAME } from "@/lib/seo/metadata";
import { breadcrumbNode, graph, SCHEMA_IDS } from "@/lib/seo/schema";
import { absoluteUrl } from "@/lib/seo/site-url";
import { playableGame } from "@/lib/server/games/publish";
import { SHOWCASE_PLAY_IDS } from "@/lib/seo/indexing";

type Props = { params: Promise<{ gameId: string }> };

type View = {
  id: string;
  title: string;
  pitch: string;
  visibility: GameVisibility;
  isOwner: boolean;
  build: { src: string; version: number | null; publishedAt: string | null } | null;
};

const INDEXED_SHOWCASE = new Set(SHOWCASE_PLAY_IDS);

const loadView = cache(async (gameId: string): Promise<View | null> => {
  const showcase = getShowcaseGame(gameId);
  if (showcase) {
    return {
      id: gameId,
      title: showcase.title,
      pitch: showcase.pitch,
      visibility: INDEXED_SHOWCASE.has(gameId) ? "public" : "link",
      isOwner: false,
      build: { src: "/preview-demo.html", version: null, publishedAt: null },
    };
  }
  const { userId } = await auth();
  return playableGame(gameId, userId ?? null);
});

const isIndexable = (game: View) => game.visibility === "public" && game.build !== null;

const gamePath = (game: View) => `/play/${encodeURIComponent(game.id)}`;

function gameDescription(game: View): string {
  const pitch = game.pitch.replace(/\s+/g, " ").trim();
  const lead = pitch ? `Play ${game.title}: ${/[.!?…]$/.test(pitch) ? pitch : `${pitch}.`}` : `Play ${game.title}.`;
  return clip(`${lead} A 3D browser game built with GameSmith's AI from a one-line prompt. No download.`, 160);
}

function gameTitle(game: View): string {
  const full = `${game.title}: Play Free in Your Browser`;
  return `${full} · ${SITE_NAME}`.length <= 60 ? full : game.title;
}

function gameStructuredData(game: View) {
  const url = absoluteUrl(gamePath(game));
  const genre = getShowcaseGame(game.id)?.genre;
  return graph(
    {
      "@type": "VideoGame",
      "@id": `${url}#game`,
      name: game.title,
      description: game.pitch || gameDescription(game),
      url,
      ...(genre ? { genre } : {}),
      gamePlatform: "Web browser",
      applicationCategory: "Game",
      operatingSystem: "Web browser",
      inLanguage: "en",
      isAccessibleForFree: true,
      offers: { "@type": "Offer", price: "0", priceCurrency: "USD", availability: "https://schema.org/InStock" },
      image: absoluteUrl(OPEN_GRAPH_IMAGE.url),
      ...(game.build?.publishedAt ? { datePublished: game.build.publishedAt } : {}),
      publisher: { "@type": "Organization", "@id": SCHEMA_IDS.organization, name: SITE_NAME, url: absoluteUrl("/") },
      isPartOf: { "@id": SCHEMA_IDS.website },
    },
    breadcrumbNode(
      [
        { name: SITE_NAME, path: "/" },
        { name: game.title, path: gamePath(game) },
      ],
      `${url}#breadcrumb`,
    ),
  );
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const game = await loadView((await params).gameId);
  if (!game) return { title: "Game not found", robots: { index: false } };
  const indexable = isIndexable(game);
  const shared = pageMetadata({
    title: gameTitle(game),
    description: gameDescription(game),
    path: gamePath(game),
  });
  return {
    ...shared,
    alternates: indexable ? shared.alternates : undefined,
    robots: indexable ? undefined : { index: false, follow: false },
  };
}

export default async function PlayPage({ params }: Props) {
  const game = await loadView((await params).gameId);
  if (!game) notFound();
  const shareable = game.visibility !== "private" && game.build;

  return (
    <main id="main" className="dark flex h-dvh flex-col bg-background text-foreground">
      {isIndexable(game) && <JsonLd data={gameStructuredData(game)} />}
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-hairline px-3 sm:px-4">
        <Link href="/" aria-label="GameSmith home" className="shrink-0 rounded-sm">
          <Wordmark height={15} />
        </Link>
        <span className="h-4 w-px bg-border" aria-hidden />
        <h1 className="min-w-0 truncate text-sm font-medium">{game.title}</h1>
        {game.build?.version != null && game.build.publishedAt && (
          <span className="hidden shrink-0 items-center gap-1.5 text-caption text-muted-foreground md:flex">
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
        <p className="shrink-0 border-b border-hairline px-4 py-1.5 text-center text-ui text-muted-foreground">
          Only you can see this. Change who can play from Share in the workspace.
        </p>
      )}
      <div className="min-h-0 flex-1 p-2 sm:p-3">
        {game.build ? (
          <PlayFrame src={game.build.src} title={`${game.title}, playable`} gameId={game.id} />
        ) : (
          <div className="relative isolate flex size-full flex-col items-center justify-center overflow-hidden rounded-xl px-6 text-center ring-1 ring-border">
            <div className="bg-dots-fade pointer-events-none absolute inset-0 -z-10 text-muted-foreground/60" aria-hidden />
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
