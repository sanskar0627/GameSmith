import type { Metadata } from "next";
import type { ReactNode } from "react";
import { cookies } from "next/headers";
import { AppSidebar } from "@/components/app/app-sidebar";
import { WelcomeDialog } from "@/components/app/welcome-dialog";
import { ServiceUnavailable } from "@/components/system/service-unavailable";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { Toaster } from "@/components/ui/toast";
import { TooltipProvider } from "@/components/ui/tooltip";
import { databaseProblem, needsMigration } from "@/lib/db/errors";
import type { GameSummary } from "@/lib/games/types";
import { getUsageSummary } from "@/lib/server/billing/summary";
import { libraryCounts } from "@/lib/server/games/library";
import { listRecentGames, toGameSummary } from "@/lib/server/games/queries";
import { trashCount } from "@/lib/server/games/trash";
import { ensureUser } from "@/lib/server/users";

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function AppLayout({ children }: { children: ReactNode }) {
  const shell = await loadShell().catch((error: unknown) => {
    const problem = databaseProblem(error);
    if (!problem) throw error;
    console.error(`[app] database unavailable: ${problem.hint} (${problem.code})`);
    return problem;
  });
  if ("hint" in shell) {
    return <ServiceUnavailable service={needsMigration(shell) ? "migrations" : "database"} detail={shell.hint} code={shell.code} />;
  }
  const { user, recent, usage, counts, trashed } = shell;
  const sidebarOpen = (await cookies()).get("sidebar_state")?.value !== "false";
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

async function loadShell() {
  const user = await ensureUser();
  const [recent, usage, counts, trashed] = await Promise.all([
    listRecentGames(user.id),
    getUsageSummary(user.id),
    libraryCounts(user.id),
    trashCount(user.id),
  ]);
  return { user, recent, usage, counts, trashed };
}
