import type { Metadata } from "next";
import Link from "next/link";
import { AppFooter } from "@/components/app/app-footer";
import { PageHeader } from "@/components/app/page-header";
import { TrashView } from "@/components/games/trash";
import { listTrash, purgeExpiredGames, toTrashedGame, TRASH_LIST_MAX } from "@/lib/server/games/trash";
import { ensureUser } from "@/lib/server/users";

export const metadata: Metadata = { title: "Trash" };

export default async function TrashPage() {
  const user = await ensureUser();
  await purgeExpiredGames({ ownerId: user.id }).catch((error) => console.error("[trash] purge on view failed", error));
  const games = await listTrash(user.id);

  return (
    <div className="flex min-h-svh flex-1 flex-col">
      <PageHeader eyebrow={<Link href="/games" className="rounded-sm transition-colors hover:text-foreground">Games</Link>} title="Trash" />
      <div className="flex flex-1 flex-col">
        <TrashView games={games.map(toTrashedGame)} capped={games.length >= TRASH_LIST_MAX} />
      </div>
      <AppFooter />
    </div>
  );
}
