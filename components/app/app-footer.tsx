import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { Wordmark } from "@/components/brand/wordmark";
import { SITE } from "@/lib/site";
import { cn } from "@/lib/utils";

const LINKS = [
  { href: "/new", label: "New game" },
  { href: "/games", label: "Games" },
  { href: "/settings/usage", label: "Usage" },
  { href: "/settings", label: "Settings" },
  { href: "/architecture", label: "Architecture" },
  { href: "/", label: "Home" },
] as const;

const linkClass =
  "inline-flex items-center gap-0.5 rounded-sm text-ui text-muted-foreground transition-colors hover:text-foreground";

export function AppFooter({ className }: { className?: string }) {
  return (
    <footer className={cn("relative mt-auto border-t border-hairline bg-sidebar", className)}>
      <div
        aria-hidden
        className="bg-dots pointer-events-none absolute inset-x-0 top-0 h-full text-foreground opacity-60 [--dots-gap:14px] [mask-image:linear-gradient(to_bottom,#000,transparent_85%)]"
      />
      <div className="relative mx-auto w-full max-w-6xl px-4 sm:px-8 3xl:max-w-[90rem]">
        <div className="flex flex-col gap-5 py-6 md:flex-row md:items-center md:justify-between">
          <div className="flex flex-col gap-1.5">
            <Link href="/games" aria-label="GameSmith games" className="w-fit rounded-sm">
              <Wordmark height={13} />
            </Link>
            <p className="text-caption text-muted-foreground">Describe it. Play it.</p>
          </div>
          <nav aria-label="Footer">
            <ul className="flex flex-wrap items-center gap-x-5 gap-y-2">
              {LINKS.map((l) => (
                <li key={l.href}>
                  <Link href={l.href} className={linkClass}>
                    {l.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        </div>
        <div className="flex flex-col gap-2 border-t border-hairline py-4 text-caption text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <span className="tabular-nums">&copy; {new Date().getFullYear()} GameSmith</span>
          <ul className="flex items-center gap-4">
            {SITE.links.map((link) => (
              <li key={link.id}>
                <a href={link.href} target="_blank" rel="noopener noreferrer" className={cn(linkClass, "text-caption")}>
                  {link.label}
                  <ArrowUpRight className="size-3 opacity-60" aria-hidden />
                  <span className="sr-only">: {link.description} (opens in a new tab)</span>
                </a>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </footer>
  );
}
