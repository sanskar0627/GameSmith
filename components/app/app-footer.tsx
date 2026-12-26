import Link from "next/link";
import { Spark } from "@/components/brand/spark";

const LINKS = [
  { href: "/", label: "Home" },
  { href: "/architecture", label: "Architecture" },
  { href: "/settings/usage", label: "Usage" },
  { href: "/settings", label: "Settings" },
] as const;

export function AppFooter() {
  return (
    <footer className="mt-auto border-t border-hairline bg-background">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-8 3xl:max-w-[90rem]">
        <p className="flex items-center gap-2 text-caption text-muted-foreground">
          <Spark size={10} />
          <span>&copy; {new Date().getFullYear()} GameSmith</span>
          <span aria-hidden className="text-border">/</span>
          <span>Describe it. Play it.</span>
        </p>
        <nav aria-label="Footer">
          <ul className="flex flex-wrap items-center gap-x-5 gap-y-1">
            {LINKS.map((l) => (
              <li key={l.href}>
                <Link
                  href={l.href}
                  className="rounded-sm text-caption text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline"
                >
                  {l.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </footer>
  );
}
