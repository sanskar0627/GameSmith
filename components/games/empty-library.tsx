import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { Spark } from "@/components/brand/spark";
import { DitherField } from "@/components/dither/dither-field";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const STARTERS = [
  {
    tag: "Adventure",
    prompt:
      "A knight crossing floating islands, collecting crystals before sunset.",
  },
  { tag: "Racing", prompt: "Low-poly racing through a neon canyon at night." },
  {
    tag: "Arcade",
    prompt: "Dodge meteors in a tiny ship with one-button controls.",
  },
];

export function EmptyLibrary({ trashed = 0 }: { trashed?: number }) {
  return (
    <>
      <div className="spanned-right relative flex flex-1 flex-col">
        <div aria-hidden className="bg-dots-fade pointer-events-none absolute inset-0 text-foreground [--dots-gap:18px]" />
        <section className="relative z-10 mx-auto flex w-full max-w-3xl flex-col items-center px-4 pt-[12vh] pb-16 text-center">
          <Spark size={28} />
          <h2 className="mt-5 font-display text-display-md sm:text-display-lg">
            Nothing forged yet.
          </h2>
          <p className="mt-3 max-w-sm text-body leading-relaxed text-muted-foreground">
            Describe one sentence of a world. GameSmith designs it, builds it,
            and hands you something to play.
          </p>
          <Link
            href="/new"
            className={cn(
              buttonVariants({ variant: "ember", size: "lg" }),
              "mt-7",
            )}
          >
            Forge your first game
          </Link>
          {trashed > 0 && (
            <Link
              href="/games/trash"
              className="mt-4 rounded-sm text-ui text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline"
            >
              {trashed === 1 ? "1 deleted game" : `${trashed} deleted games`} in Trash
            </Link>
          )}

          <div className="@container mt-14 w-full">
            <p className="label-meta mb-3 text-left text-muted-foreground">
              Or start from an idea
            </p>
            <ul className="grid gap-3 @2xl:grid-cols-3">
              {STARTERS.map((s) => (
                <li key={s.prompt}>
                  <Link
                    href={{ pathname: "/new", query: { prompt: s.prompt } }}
                    className="group flex h-full flex-col justify-between gap-6 rounded-xl border border-border bg-card p-4 text-left transition-colors hover:border-foreground/25"
                  >
                    <span className="flex items-center justify-between">
                      <span className="label-meta text-muted-foreground">
                        {s.tag}
                      </span>
                      <ArrowUpRight className="size-4 text-muted-foreground transition-colors group-hover:text-foreground" />
                    </span>
                    <span className="font-display text-xl leading-snug italic">
                      &ldquo;{s.prompt}&rdquo;
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </section>
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 bottom-0 h-24 opacity-70"
        >
          <DitherField
            scene="clouds"
            pixel={3}
            seed={8}
            palette={["transparent", "--dither-mid"]}
            bias={-0.18}
          />
        </div>
      </div>
    </>
  );
}
