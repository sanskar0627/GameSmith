import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { Wordmark } from "@/components/brand/wordmark";
import { LEGAL_LINKS } from "@/components/legal/legal-links";
import { SITE } from "@/lib/site";
import { cn } from "@/lib/utils";

const PRODUCT = [
  { href: "/#how", label: "How it works" },
  { href: "/#pricing", label: "Pricing" },
  { href: "/architecture", label: "Architecture" },
  { href: "/games", label: "Open GameSmith" },
];

const linkClass =
  "inline-flex items-center gap-0.5 rounded-sm text-ui text-muted-foreground transition-colors hover:text-foreground";

export function SiteFooter({ className }: { className?: string }) {
  const year = new Date().getFullYear();
  return (
    <footer className={cn("relative bg-linear-to-b from-transparent via-background/95 via-25% to-background pt-16 text-foreground", className)}>
      <div className="mx-auto w-full max-w-6xl px-4 sm:px-8">
        <div className="grid gap-10 border-t border-hairline py-12 sm:grid-cols-[1fr_auto_auto] sm:gap-16">
          <div className="flex max-w-xs flex-col gap-3">
            <Link href="/" aria-label="GameSmith home" className="w-fit rounded-sm">
              <Wordmark height={15} />
            </Link>
            <p className="text-ui text-muted-foreground text-pretty">
              Describe a world in one sentence. Play it in your browser a minute later.
            </p>
          </div>
          <FooterColumn title="Product">
            {PRODUCT.map((item) => (
              <li key={item.href}>
                <Link href={item.href} className={linkClass}>
                  {item.label}
                </Link>
              </li>
            ))}
          </FooterColumn>
          <FooterColumn title="Creator">
            {SITE.links.map((link) => (
              <li key={link.id}>
                <a href={link.href} target="_blank" rel="noopener noreferrer" className={linkClass}>
                  {link.label}
                  <ArrowUpRight className="size-3.5 opacity-60" aria-hidden />
                  <span className="sr-only">: {link.description} (opens in a new tab)</span>
                </a>
              </li>
            ))}
          </FooterColumn>
        </div>
        <div className="flex flex-col gap-2 border-t border-hairline py-5 text-caption text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <span className="tabular-nums">&copy; {year} GameSmith</span>
          <nav aria-label="Legal" className="flex gap-4">
            {LEGAL_LINKS.map((link) => (
              <Link key={link.href} href={link.href} className={linkClass}>
                {link.label}
              </Link>
            ))}
          </nav>
          <span>{SITE.attribution}</span>
        </div>
      </div>
    </footer>
  );
}

function FooterColumn({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3">
      <p className="label-meta text-foreground">{title}</p>
      <ul className="flex flex-col gap-2">{children}</ul>
    </div>
  );
}
