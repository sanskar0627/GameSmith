"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowUpRight, BarChart3, BookOpen, Home, LayoutGrid, Plus, Settings, Trash2 } from "lucide-react";
import { Wordmark } from "@/components/brand/wordmark";
import { Spark } from "@/components/brand/spark";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
} from "@/components/ui/sidebar";
import type { GameSummary } from "@/lib/games/types";
import { AccountMenu } from "./account-menu";
import { SparksMeter } from "./sparks-meter";
import { GameNavItem } from "./game-nav-item";

const IDEAS = [
  { tag: "Adventure", prompt: "A knight crossing floating islands, collecting crystals before sunset." },
  { tag: "Racing", prompt: "Low-poly racing through a neon canyon at night." },
  { tag: "Arcade", prompt: "Dodge meteors in a tiny ship with one-button controls." },
];

const EXPLORE = [
  { href: "/", label: "Home", icon: Home },
  { href: "/architecture", label: "Architecture", icon: BookOpen },
] as const;

const navItemClass =
  "relative data-active:bg-sidebar-accent data-active:font-medium before:absolute before:inset-y-2 before:left-0 before:w-0.5 before:rounded-full before:bg-ember before:opacity-0 data-active:before:opacity-100 group-data-[collapsible=icon]:before:hidden";

const groupLabelClass = "label-meta h-7 px-2 text-muted-foreground";

export type SidebarCounts = { games: number; trash: number };

export function AppSidebar({
  games,
  sparks,
  counts,
}: {
  games: GameSummary[];
  sparks: { used: number; allowance: number; extra?: number };
  counts: SidebarCounts;
}) {
  const pathname = usePathname();
  const isActive = (href: string, exact = false) => (exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`));

  const workspace = [
    { href: "/games", label: "Games", icon: LayoutGrid, active: isActive("/games", true), badge: counts.games },
    { href: "/games/trash", label: "Trash", icon: Trash2, active: isActive("/games/trash"), badge: counts.trash },
    { href: "/settings/usage", label: "Usage", icon: BarChart3, active: isActive("/settings/usage") || isActive("/settings/billing"), badge: 0 },
    {
      href: "/settings",
      label: "Settings",
      icon: Settings,
      active: isActive("/settings") && !isActive("/settings/usage") && !isActive("/settings/billing"),
      badge: 0,
    },
  ];

  return (
    <Sidebar collapsible="icon" className="border-sidebar-border">
      <nav aria-label="Main" className="contents">
        <SidebarHeader className="gap-3 border-b border-sidebar-border px-3 pt-4 pb-3 group-data-[collapsible=icon]:px-2">
          <Link
            href="/games"
            aria-label="GameSmith"
            className="flex h-8 items-center rounded-sm px-1 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0"
          >
            <Wordmark height={15} className="group-data-[collapsible=icon]:hidden" />
            <Spark size={14} className="hidden group-data-[collapsible=icon]:block" title="GameSmith" />
          </Link>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton
                tooltip="New game"
                isActive={pathname === "/new"}
                render={<Link href="/new" />}
                className="h-9 border border-sidebar-border bg-background/70 font-medium hover:bg-sidebar-accent data-active:border-foreground/20 data-active:bg-sidebar-accent group-data-[collapsible=icon]:size-8!"
              >
                <Plus className="text-ember-text" />
                <span className="group-data-[collapsible=icon]:hidden">New game</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarHeader>

        <SidebarContent className="gap-1 py-2">
          <SidebarGroup className="py-1">
            <SidebarGroupLabel className={groupLabelClass}>Workspace</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {workspace.map(({ href, label, icon: Icon, active, badge }) => (
                  <SidebarMenuItem key={href}>
                    <SidebarMenuButton tooltip={label} isActive={active} render={<Link href={href} />} className={navItemClass}>
                      <Icon />
                      <span>{label}</span>
                    </SidebarMenuButton>
                    {badge > 0 && (
                      <SidebarMenuBadge className="font-mono text-caption font-normal text-muted-foreground">{badge}</SidebarMenuBadge>
                    )}
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>

          <SidebarGroup className="py-1 group-data-[collapsible=icon]:hidden">
            <SidebarGroupLabel className={groupLabelClass}>{games.length > 0 ? "Recent" : "Start from an idea"}</SidebarGroupLabel>
            <SidebarGroupContent>
              {games.length > 0 ? (
                <SidebarMenu>
                  {games.map((g) => (
                    <GameNavItem key={g.id} game={g} active={pathname === `/g/${g.id}`} />
                  ))}
                </SidebarMenu>
              ) : (
                <>
                  <SidebarMenu>
                    {IDEAS.map((idea) => (
                      <SidebarMenuItem key={idea.tag}>
                        <SidebarMenuButton
                          render={<Link href={{ pathname: "/new", query: { prompt: idea.prompt } }} />}
                          className="group/idea h-auto items-start gap-2.5 py-1.5"
                        >
                          <span aria-hidden className="relative mt-0.5 size-4 shrink-0 overflow-hidden rounded-[3px] bg-sidebar-accent ring-1 ring-sidebar-border">
                            <span className="absolute inset-0 bg-ember/70 dither-25 [--dither-cell:4px]" />
                          </span>
                          <span className="grid min-w-0 flex-1 leading-tight">
                            <span className="text-ui font-medium">{idea.tag}</span>
                            <span className="truncate text-caption text-muted-foreground">{idea.prompt}</span>
                          </span>
                          <ArrowUpRight className="mt-0.5 size-3.5! text-muted-foreground opacity-0 transition-opacity group-hover/idea:opacity-100" />
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    ))}
                  </SidebarMenu>
                  <p className="px-2 pt-2 text-caption text-muted-foreground/80">Your recent games will show up here.</p>
                </>
              )}
            </SidebarGroupContent>
          </SidebarGroup>

          <SidebarGroup className="mt-auto py-1">
            <SidebarGroupLabel className={groupLabelClass}>Explore</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {EXPLORE.map(({ href, label, icon: Icon }) => (
                  <SidebarMenuItem key={href}>
                    <SidebarMenuButton tooltip={label} render={<Link href={href} />} className="text-muted-foreground hover:text-foreground">
                      <Icon />
                      <span>{label}</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>

        <SidebarFooter className="gap-1 border-t border-sidebar-border p-2">
          <SparksMeter {...sparks} />
          <AccountMenu />
        </SidebarFooter>
      </nav>
      <SidebarRail />
    </Sidebar>
  );
}
