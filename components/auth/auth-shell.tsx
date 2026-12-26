import Link from "next/link";
import type { ReactNode } from "react";
import { Wordmark } from "@/components/brand/wordmark";
import { Spark } from "@/components/brand/spark";
import { DitherField } from "@/components/dither/dither-field";
import { PLANS } from "@/lib/billing/pricing";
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

const STEPS = [
  { title: "Describe", body: "One sentence about the world and the goal." },
  { title: "Shape", body: "Smith plans it with you before writing code." },
  { title: "Play", body: "A real browser game, versioned and shareable." },
];

const fmt = (n: number) => n.toLocaleString("en-US");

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
          <ol className="mt-10 hidden max-w-lg grid-cols-3 gap-px overflow-hidden rounded-xl border border-foreground/10 bg-foreground/10 lg:grid short:hidden">
            {STEPS.map((step, i) => (
              <li key={step.title} className="flex flex-col gap-1.5 bg-background/75 p-4 backdrop-blur-sm">
                <span className="label-pixel text-ember-text">0{i + 1}</span>
                <span className="text-sm font-medium text-foreground">{step.title}</span>
                <span className="text-caption text-muted-foreground">{step.body}</span>
              </li>
            ))}
          </ol>
        </div>
      </aside>

      <main id="main" className="relative isolate flex flex-col overflow-hidden bg-background px-5 py-8 sm:px-10 max-lg:squat:py-4 lg:px-6 lg:py-10 xl:px-10">
        <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 bg-dots-fade text-foreground [--dots-gap:18px]" />
        <div className="relative z-10 mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-6">
          {variant === "sign-up" && (
            <p className="mb-6 flex w-fit items-center gap-2 rounded-sm border border-border bg-card/80 px-2.5 py-1 text-caption text-muted-foreground backdrop-blur-sm">
              <Spark size={14} />
              <span>
                Free plan includes <span className="font-medium text-foreground tabular-nums">{fmt(PLANS[0].sparks)}</span> sparks a month
              </span>
            </p>
          )}
          {children}
        </div>
        <footer className="relative z-10 mx-auto flex w-full max-w-sm flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-hairline pt-5">
          <span className="text-caption text-muted-foreground">&copy; {new Date().getFullYear()} GameSmith</span>
          <nav aria-label="Auth" className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Link href={variant === "sign-in" ? "/sign-up" : "/sign-in"} className="text-ui text-muted-foreground transition-colors hover:text-foreground">
              {variant === "sign-in" ? "Create account" : "Sign in"}
            </Link>
            {LEGAL_LINKS.map((link) => (
              <Link key={link.href} href={link.href} className="text-ui text-muted-foreground transition-colors hover:text-foreground">
                {link.label}
              </Link>
            ))}
            <Link href="/" className="text-ui text-muted-foreground transition-colors hover:text-foreground">
              Back home
            </Link>
          </nav>
        </footer>
      </main>
    </div>
  );
}
