import type { Metadata } from "next";
import { PageHeader } from "@/components/app/page-header";
import { EmptyLibrary } from "@/components/games/empty-library";
import { Library } from "@/components/games/library";
import { parseLibraryQuery } from "@/lib/games/library";
import { libraryCounts, listLibraryPage } from "@/lib/server/games/library";
import { toGameCard } from "@/lib/server/games/queries";
import { trashCount } from "@/lib/server/games/trash";
import { ensureUser } from "@/lib/server/users";

export const metadata: Metadata = { title: "Games" };

export default async function GamesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await ensureUser();
  const query = parseLibraryQuery(await searchParams);
  const [counts, page, trashed] = await Promise.all([libraryCounts(user.id), listLibraryPage(user.id, query), trashCount(user.id)]);

  return (
    <>
      <PageHeader title="Games" />
      {counts.all > 0 ? (
        <Library query={query} counts={counts} trashed={trashed} page={{ games: page.games.map(toGameCard), nextCursor: page.nextCursor }} />
      ) : (
        <EmptyLibrary trashed={trashed} />
      )}
    </>
  );
}
