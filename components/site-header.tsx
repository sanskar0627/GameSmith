import Link from "next/link";
import { Show, SignInButton, SignUpButton, UserButton } from "@clerk/nextjs";
import { Wordmark } from "@/components/brand/wordmark";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const NAV = [
  { href: "/#how", label: "How it works", hideBelow: "md" },
  { href: "/architecture", label: "Architecture", hideBelow: "xs" },
] as const;

const navLink =
  "inline-flex h-8 items-center rounded-md px-2.5 text-ui font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground";

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 h-14 border-b border-hairline bg-background/80 backdrop-blur-md backdrop-saturate-150 supports-[backdrop-filter]:bg-background/70">
      <div className="mx-auto flex h-full max-w-6xl items-center gap-1 px-3 min-[380px]:px-4 sm:px-8">
        <Link
          href="/"
          aria-label="GameSmith home"
          className="flex h-8 shrink-0 items-center rounded-md pr-2 text-foreground"
        >
          <Wordmark height={15} />
        </Link>
        <span aria-hidden className="mx-2 hidden h-4 w-px bg-border min-[380px]:block" />
        <nav aria-label="Main" className="flex min-w-0 items-center">
          {NAV.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                navLink,
                item.hideBelow === "md" ? "hidden md:inline-flex" : "max-[379px]:hidden",
              )}
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <Show when="signed-out">
            <SignInButton>
              <button type="button" className={cn(navLink, "cursor-pointer")}>
                Sign in
              </button>
            </SignInButton>
            <SignUpButton>
              <Button variant="default" className="ml-1 h-8 px-3 text-ui">
                Start forging
              </Button>
            </SignUpButton>
          </Show>
          <Show when="signed-in">
            <Link href="/games" className={buttonVariants({ variant: "default", className: "ml-1 h-8 px-3 text-ui" })}>
              Open GameSmith
            </Link>
            <span aria-hidden className="mx-2 h-4 w-px bg-border" />
            <div className="flex size-8 items-center justify-center">
              <UserButton />
            </div>
          </Show>
        </div>
      </div>
    </header>
  );
}
