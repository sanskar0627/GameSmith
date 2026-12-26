import type { Metadata } from "next";
import type { ReactNode } from "react";
import { cookies } from "next/headers";
import { AppSidebar } from "@/components/app/app-sidebar";
import { WelcomeDialog } from "@/components/app/welcome-dialog";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { Toaster } from "@/components/ui/toast";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { GameSummary } from "@/lib/games/types";
import { getUsageSummary } from "@/lib/server/billing/summary";
import { libraryCounts } from "@/lib/server/games/library";
import { listRecentGames, toGameSummary } from "@/lib/server/games/queries";
import { trashCount } from "@/lib/server/games/trash";
import { ensureUser } from "@/lib/server/users";

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function AppLayout({ children }: { children: ReactNode }) {
  const user = await ensureUser();
  const sidebarOpen = (await cookies()).get("sidebar_state")?.value !== "false";
  const [recent, usage, counts, trashed] = await Promise.all([
    listRecentGames(user.id),
    getUsageSummary(user.id),
    libraryCounts(user.id),
    trashCount(user.id),
  ]);
  const recentGames: GameSummary[] = recent.map(toGameSummary);
  const sparks = { used: usage.used, allowance: usage.allowance, extra: usage.purchased };

  return (
    <TooltipProvider>
      <Toaster>
        <SidebarProvider defaultOpen={sidebarOpen}>
          <AppSidebar games={recentGames} sparks={sparks} counts={{ games: counts.all, trash: trashed }} />
          <SidebarInset id="main" className="min-w-0 bg-background">{children}</SidebarInset>
          <WelcomeDialog welcomed={Boolean(user.welcomedAt)} />
        </SidebarProvider>
      </Toaster>
    </TooltipProvider>
  );
}
