import Link from "next/link";
import { DitherField } from "@/components/dither/dither-field";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * The 404 message. The root not-found page wraps it in <main>; inside the app
 * shell (which already is the main landmark) it renders as a plain region.
 */
export function NotFoundState({ inShell = false }: { inShell?: boolean }) {
  const Root = inShell ? "div" : "main";
  return (
    <Root
      id={inShell ? undefined : "main"}
      className={cn(
        "spanned-right relative isolate flex flex-col items-center justify-center overflow-hidden bg-background px-6 pb-40 text-center",
        inShell ? "flex-1" : "min-h-dvh",
      )}
    >
      <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 -z-10 h-56">
        <DitherField scene="clouds" pixel={3} seed={12} palette={["transparent", "--dither-mid"]} bias={-0.1} />
      </div>
      <p className="font-pixel text-6xl text-ember-text tabular-nums sm:text-7xl">404</p>
      <h1 className="mt-5 font-display text-display-md sm:text-display-lg">This world wasn&rsquo;t forged.</h1>
      <p className="mt-2 max-w-sm text-[15px] text-muted-foreground">
        The link may be old, or the game was made private. Nothing here but fog.
      </p>
      <div className="mt-7 flex flex-wrap justify-center gap-2">
        <Link href="/games" className={buttonVariants()}>
          Your games
        </Link>
        <Link href={inShell ? "/new" : "/"} className={buttonVariants({ variant: "ghost" })}>
          {inShell ? "Start a new game" : "Home"}
        </Link>
      </div>
    </Root>
  );
}
