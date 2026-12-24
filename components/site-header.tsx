import Link from "next/link";
import { Show, SignInButton, SignUpButton, UserButton } from "@clerk/nextjs";
import { Wordmark } from "@/components/brand/wordmark";
import { Button, buttonVariants } from "@/components/ui/button";

/**
 * Public header (landing, marketing). The signed-in app gets its own shell.
 */
export function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b border-hairline bg-background/85 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-2 px-3 min-[380px]:px-4 sm:px-8">
        <Link href="/" aria-label="GameSmith home" className="shrink-0 rounded-sm py-2">
          <Wordmark height={15} />
        </Link>
        <nav className="flex min-w-0 items-center gap-1 min-[380px]:gap-2">
          {/* The smallest phones keep the two actions; the footer links the architecture page too. */}
          <Link
            href="/architecture"
            className={buttonVariants({ variant: "ghost", size: "sm", className: "max-[379px]:hidden" })}
          >
            Architecture
          </Link>
          <Show when="signed-out">
            <SignInButton>
              <Button variant="ghost" size="sm">
                Sign in
              </Button>
            </SignInButton>
            <SignUpButton>
              <Button variant="ember" size="sm">
                Start forging
              </Button>
            </SignUpButton>
          </Show>
          <Show when="signed-in">
            <Link href="/games" className={buttonVariants({ variant: "ember", size: "sm" })}>
              Open GameSmith
            </Link>
            <UserButton />
          </Show>
        </nav>
      </div>
    </header>
  );
}
