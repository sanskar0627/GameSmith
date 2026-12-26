import Link from "next/link";
import type { ReactNode } from "react";
import { Wordmark } from "@/components/brand/wordmark";
import { Spark } from "@/components/brand/spark";
import { DitherField } from "@/components/dither/dither-field";
import { LEGAL_LINKS } from "@/components/legal/legal-links";
import { PromptTicker } from "./prompt-ticker";

type AuthShellProps = {
  variant: "sign-in" | "sign-up";
  children: ReactNode;
};

const COPY = {
  "sign-in": {
    eyebrow: "Welcome back",
    title: (
      <>
        The forge is <em className="text-ember">still warm.</em>
      </>
    ),
    scene: "horizon",
    seed: 11,
  },
  "sign-up": {
    eyebrow: "New world",
    title: (
      <>
        Your first world is <em className="text-ember">one sentence away.</em>
      </>
    ),
    scene: "dawn",
    seed: 4,
  },
} as const;

export function AuthShell({ variant, children }: AuthShellProps) {
  const copy = COPY[variant];

  return (
    <div className="grid min-h-dvh grid-rows-[auto_1fr] lg:grid-cols-[minmax(0,7fr)_minmax(28rem,5fr)] lg:grid-rows-1 spanned:grid-cols-[env(viewport-segment-left_1_0)_minmax(0,1fr)] spanned:grid-rows-1">
      <aside className="dark relative isolate flex h-44 flex-col overflow-hidden bg-background p-5 text-foreground sm:h-56 sm:p-8 max-lg:squat:h-20 max-lg:squat:p-4 lg:h-auto lg:min-h-dvh lg:p-12 spanned:h-auto spanned:min-h-dvh">
        <div className="absolute inset-0 -z-10">
          <DitherField
            scene={copy.scene}
            seed={copy.seed}
            pixel={3}
            palette={["--dither-ink", "--color-ember-900", "--ember", "--color-ember-200"]}
          />
        </div>
        <Link href="/" aria-label="GameSmith home" className="w-fit rounded-sm">
          <Wordmark height={30} className="hidden text-foreground sm:block" />
          <Wordmark height={15} className="text-foreground sm:hidden" />
        </Link>
        <div className="mt-5 max-w-xl sm:mt-8 lg:mt-[9vh] short:lg:mt-[6vh]">
          <p className="label-pixel flex items-center gap-2 text-ember-text max-lg:squat:hidden lg:mb-4">
            <Spark size={14} /> {copy.eyebrow}
          </p>
          <h1 className="sr-only font-display text-display-xl text-foreground lg:not-sr-only">{copy.title}</h1>
          <PromptTicker className="mt-8 hidden max-w-md lg:flex short:hidden" />
        </div>
      </aside>

      <main id="main" className="grain flex flex-col bg-background px-5 py-8 sm:px-10 max-lg:squat:py-4 lg:px-6 lg:py-10 xl:px-10">
        <div className="relative z-10 mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-6">{children}</div>
        <footer className="relative z-10 mx-auto flex w-full max-w-sm flex-wrap items-center justify-between gap-x-4 gap-y-2 pt-6">
          <span className="text-caption text-muted-foreground">&copy; {new Date().getFullYear()} GameSmith</span>
          <nav aria-label="Site" className="flex items-center gap-4">
            {[...LEGAL_LINKS, { href: "/", label: "Back home" }].map((link) => (
              <Link key={link.href} href={link.href} className="text-ui text-muted-foreground transition-colors hover:text-foreground">
                {link.label}
              </Link>
            ))}
          </nav>
        </footer>
      </main>
    </div>
  );
}
