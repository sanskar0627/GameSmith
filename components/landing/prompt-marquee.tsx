import { Spark } from "@/components/brand/spark";

const PROMPTS = [
  "A knight crossing floating islands, collecting crystals before the sun sets",
  "Dodge meteors in a tiny ship while the sky keeps falling",
  "Ride across a desert at dusk, following rumors of a buried city",
  "A lighthouse keeper fending off sea fog with a single lantern",
  "Neon hover racing on a track that rebuilds itself every lap",
  "A fox sneaking through a snowy village to steal back its kits",
  "Stack moon rocks into a tower before the tide rolls in",
  "A tiny robot gardening on a ring station orbiting Saturn",
];

const CSS = `
@keyframes gs-marquee { from { transform: translate3d(0,0,0) } to { transform: translate3d(-50%,0,0) } }
.gs-marquee-track { animation: gs-marquee 90s linear infinite; }
.gs-marquee:hover .gs-marquee-track { animation-play-state: paused; }
@media (prefers-reduced-motion: reduce) { .gs-marquee-track { animation: none; } }
`;

function Row({ hidden }: { hidden?: boolean }) {
  return (
    <ul aria-hidden={hidden || undefined} className="flex shrink-0 items-center">
      {PROMPTS.map((p) => (
        <li key={p} className="flex shrink-0 items-center gap-6 pr-6 text-ui whitespace-nowrap text-muted-foreground">
          <Spark size={7} className="text-ember" />
          <span>&ldquo;{p}&rdquo;</span>
        </li>
      ))}
    </ul>
  );
}

export function PromptMarquee() {
  return (
    <section aria-label="Example prompts" className="relative border-y border-hairline bg-surface">
      <style href="gs-marquee" precedence="default">
        {CSS}
      </style>
      <div className="mx-auto flex h-12 max-w-none items-center">
        <p className="label-pixel hidden h-full shrink-0 items-center gap-2 border-r border-hairline bg-surface px-5 text-foreground sm:flex sm:px-8">
          <span className="size-1.5 animate-pixel-blink bg-ember" aria-hidden />
          Forged from one sentence
        </p>
        <div className="gs-marquee relative flex min-w-0 flex-1 overflow-hidden [mask-image:linear-gradient(to_right,transparent,#000_6%,#000_94%,transparent)]">
          <div className="gs-marquee-track flex w-max">
            <Row />
            <Row hidden />
          </div>
        </div>
      </div>
    </section>
  );
}
