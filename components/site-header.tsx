import Link from "next/link";
import { Show, SignInButton, SignUpButton, UserButton } from "@clerk/nextjs";
import { Wordmark } from "@/components/brand/wordmark";
import { HeaderShell } from "@/components/landing/header-shell";
import { NavLink } from "@/components/landing/nav-link";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const NAV = [
  { href: "/#how", label: "How it works", hideBelow: "md" },
  { href: "/#pricing", label: "Pricing", hideBelow: "sm" },
  { href: "/architecture", label: "Architecture", hideBelow: "xs" },
] as const;

const navLink =
  "inline-flex h-8 items-center rounded-md px-2.5 text-ui font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground";

export function SiteHeader() {
  return (
    <HeaderShell>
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
            <NavLink
              key={item.href}
              href={item.href}
              className={cn(
                navLink,
                item.hideBelow === "md" ? "hidden md:inline-flex" : item.hideBelow === "sm" ? "hidden sm:inline-flex" : "max-[379px]:hidden",
              )}
            >
              {item.label}
            </NavLink>
          ))}
        </nav>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <Show when="signed-out">
            <SignInButton forceRedirectUrl="/games" signUpForceRedirectUrl="/games">
              <button type="button" className={cn(navLink, "cursor-pointer")}>
                Sign in
              </button>
            </SignInButton>
            <SignUpButton forceRedirectUrl="/games" signInForceRedirectUrl="/games">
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
    </HeaderShell>
  );
}
