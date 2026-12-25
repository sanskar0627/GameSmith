import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { GameNotFoundError, requireGameAccessFor } from "@/lib/server/games/access";
import { ensureUser } from "@/lib/server/users";

const isReviewRoute = (gameId: string) => gameId === "demo" && process.env.NODE_ENV !== "production";

export default async function GameLayout({ children, params }: { children: ReactNode; params: Promise<{ gameId: string }> }) {
  const { gameId } = await params;
  if (!isReviewRoute(gameId)) {
    const user = await ensureUser();
    await requireGameAccessFor(gameId, user.id, "write").catch((error: unknown) => {
      if (error instanceof GameNotFoundError) notFound();
      throw error;
    });
  }
  return children;
}
