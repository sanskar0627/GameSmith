import Link from "next/link";
import { ArrowRight, ArrowUpRight, Trash2 } from "lucide-react";
import { Spark } from "@/components/brand/spark";
import { buttonVariants } from "@/components/ui/button";
import { GameCover } from "./game-cover";

const STARTERS = [
  { tag: "Adventure", seed: 3, prompt: "A knight crossing floating islands, collecting crystals before sunset." },
  { tag: "Racing", seed: 10, prompt: "Low-poly racing through a neon canyon at night." },
  { tag: "Arcade", seed: 7, prompt: "Dodge meteors in a tiny ship with one-button controls." },
];

const STEPS = ["Describe a world", "Agent builds it", "Play and share"];

export function EmptyLibrary({ trashed = 0 }: { trashed?: number }) {
  return (
    <div className="spanned-right relative flex flex-1 flex-col">
      <div aria-hidden className="bg-dots-fade pointer-events-none absolute inset-0 text-foreground [--dots-gap:18px]" />
      <section className="relative z-10 mx-auto flex w-full max-w-4xl flex-col items-center px-4 pt-[10vh] pb-20 text-center sm:px-8">
        <span className="label-pixel inline-flex items-center gap-2 rounded-sm border border-hairline bg-card/80 px-2.5 py-1 text-muted-foreground backdrop-blur-sm">
          <Spark size={9} twinkle /> Your library
        </span>
        <h2 className="mt-6 font-display text-display-md text-balance sm:text-display-lg">
          Nothing forged <em className="text-ember-text">yet.</em>
        </h2>
        <p className="mt-3 max-w-md text-body leading-relaxed text-muted-foreground text-pretty">
          Describe one sentence of a world. GameSmith designs it, builds it, and hands you something to play.
        </p>
        <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
          <Link href="/new" className={buttonVariants({ variant: "ember", size: "lg" })}>
            Forge your first game <ArrowRight data-icon="inline-end" />
          </Link>
          {trashed > 0 && (
            <Link href="/games/trash" className={buttonVariants({ variant: "ghost", size: "lg" })}>
              <Trash2 data-icon="inline-start" />
              {trashed === 1 ? "1 in Trash" : `${trashed} in Trash`}
            </Link>
          )}
        </div>
        <ol className="mt-8 flex flex-wrap items-center justify-center gap-x-2 gap-y-2 text-caption text-muted-foreground">
          {STEPS.map((step, i) => (
            <li key={step} className="flex items-center gap-2">
              <span className="grid size-5 place-items-center rounded-sm border border-hairline bg-card font-pixel text-[11px] text-foreground">
                {i + 1}
              </span>
              {step}
              {i < STEPS.length - 1 && <span aria-hidden className="mx-1 h-px w-6 bg-border" />}
            </li>
          ))}
        </ol>

        <div className="@container mt-14 w-full">
          <div className="mb-4 flex items-center gap-3">
            <p className="label-meta shrink-0 text-muted-foreground">Or start from an idea</p>
            <span aria-hidden className="h-px flex-1 bg-hairline" />
          </div>
          <ul className="grid gap-4 @2xl:grid-cols-3">
            {STARTERS.map((s) => (
              <li key={s.prompt}>
                <Link
                  href={{ pathname: "/new", query: { prompt: s.prompt } }}
                  className="group flex h-full flex-col overflow-hidden rounded-xl border border-border bg-card text-left transition-[border-color,box-shadow,translate] duration-200 ease-forge hover:-translate-y-0.5 hover:border-foreground/20 hover:shadow-float"
                >
                  <div className="relative aspect-[16/9] overflow-hidden border-b border-hairline">
                    <GameCover title={s.tag} seed={s.seed} className="absolute inset-0 transition-transform duration-500 ease-forge group-hover:scale-[1.03]" />
                    <span className="label-pixel absolute top-2.5 left-2.5 rounded-sm bg-night/75 px-2 py-1 text-bone backdrop-blur-sm">
                      {s.tag}
                    </span>
                  </div>
                  <div className="flex flex-1 flex-col justify-between gap-4 p-4">
                    <span className="font-display text-xl leading-snug italic text-pretty">&ldquo;{s.prompt}&rdquo;</span>
                    <span className="flex items-center gap-1 text-ui text-muted-foreground transition-colors group-hover:text-ember-text">
                      Use this idea <ArrowUpRight className="size-3.5" />
                    </span>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </section>
    </div>
  );
}
