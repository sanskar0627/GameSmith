import type { Metadata } from "next";
import type { ComponentType, ReactNode } from "react";
import Link from "next/link";
import { currentUser } from "@clerk/nextjs/server";
import { ArrowRight, ArrowUp, Check, Code2, History, KeyRound, Share2 } from "lucide-react";
import { Spark } from "@/components/brand/spark";
import { DitherField } from "@/components/dither/dither-field";
import { GameCover } from "@/components/games/game-cover";
import { GameStatusChip } from "@/components/games/game-status";
import { AuthCta } from "@/components/landing/auth-cta";
import { DotGrid, Glow } from "@/components/landing/dot-grid";
import { DottedRule } from "@/components/landing/dotted-rule";
import { PromptMarquee } from "@/components/landing/prompt-marquee";
import { Pricing } from "@/components/landing/pricing";
import { SectionHeading } from "@/components/landing/section-heading";
import { SiteFooter } from "@/components/site-footer";
import { Kbd } from "@/components/ui/kbd";
import { PLANS } from "@/lib/billing/pricing";
import { DEMO_FILES, SHOWCASE_GAMES } from "@/lib/games/mock";
import { JsonLd } from "@/lib/seo/json-ld";
import { OPEN_GRAPH_IMAGE, pageMetadata } from "@/lib/seo/metadata";
import { applicationNode, creatorNode, graph, organizationNode, SCHEMA_IDS, websiteNode } from "@/lib/seo/schema";
import { absoluteUrl } from "@/lib/seo/site-url";

const HOME_TITLE = "GameSmith: AI 3D Game Generator, From Text to Playable";
const HOME_DESCRIPTION =
  "Describe a game in one sentence and GameSmith's AI agent builds a playable 3D browser game in real three.js code. Keep shaping it in chat, then own the source.";

export const metadata: Metadata = pageMetadata({ title: HOME_TITLE, description: HOME_DESCRIPTION, path: "/", absoluteTitle: true });

const HOME_STRUCTURED_DATA = graph(
  websiteNode(),
  organizationNode(),
  creatorNode(),
  applicationNode(),
  {
    "@type": "WebPage",
    "@id": `${absoluteUrl("/")}#webpage`,
    url: absoluteUrl("/"),
    name: HOME_TITLE,
    description: HOME_DESCRIPTION,
    inLanguage: "en",
    isPartOf: { "@id": SCHEMA_IDS.website },
    about: { "@id": SCHEMA_IDS.application },
    mainEntity: { "@id": SCHEMA_IDS.application },
    primaryImageOfPage: { "@type": "ImageObject", url: absoluteUrl(OPEN_GRAPH_IMAGE.url), width: OPEN_GRAPH_IMAGE.width, height: OPEN_GRAPH_IMAGE.height },
  },
);

const NIGHT_PALETTE = ["--dither-ink", "--color-ember-900", "--ember", "--color-ember-200"];

export default async function Home() {
  const user = await currentUser();
  const showcase = SHOWCASE_GAMES;
  const snippet = DEMO_FILES[0].content.split("\n").slice(6, 23);

  return (
    <main id="main" className="flex flex-1 flex-col">
      <JsonLd data={HOME_STRUCTURED_DATA} />
      <section data-header-tone="dark" className="dark relative isolate -mt-14 overflow-hidden bg-background text-foreground">
        <div className="absolute inset-0 -z-10">
          <DitherField scene="dawn" seed={4} pixel={3} palette={NIGHT_PALETTE} />
        </div>
        <DotGrid gap={24} fade="bottom" className="-z-10 h-[60%] opacity-60" />
        <Glow className="-top-40 left-1/2 -z-10 h-[420px] w-[720px] -translate-x-1/2 opacity-70" />
        <div className="mx-auto w-full max-w-6xl px-4 pt-[calc(10vh+3.5rem)] pb-[58vh] sm:px-8">
          <p className="label-pixel mb-6 inline-flex items-center gap-2 rounded-sm border border-white/10 bg-night/50 px-2.5 py-1.5 text-ember-text backdrop-blur-sm">
            <Spark size={14} /> {user ? `Welcome back${user.firstName ? `, ${user.firstName}` : ""}` : "AI game forge"}
          </p>
          <h1 className="max-w-3xl font-display text-display-lg text-balance text-foreground sm:text-display-xl lg:text-display-2xl">
            Describe a world. <em className="text-ember">We&rsquo;ll forge it.</em>
          </h1>
          <p className="mt-6 max-w-lg text-body leading-relaxed text-bone-300 sm:text-lg sm:leading-relaxed">
            Type an idea. GameSmith designs it, builds it in real code, and hands you a playable 3D game you can keep shaping in
            conversation.
          </p>
          <div className="mt-9 flex flex-wrap items-center gap-5">
            <AuthCta />
            <a
              href="#how"
              className="group inline-flex items-center gap-1.5 text-sm text-bone-300 underline-offset-4 transition-colors hover:text-foreground hover:underline"
            >
              See how it works
              <span aria-hidden className="transition-transform duration-150 group-hover:translate-y-0.5">
                ↓
              </span>
            </a>
            <ul className="flex flex-wrap gap-x-5 gap-y-2 text-ui text-bone-300 max-lg:basis-full lg:ml-3 lg:border-l lg:border-white/10 lg:pl-8">
              {HERO_POINTS.map((t) => (
                <li key={t} className="flex items-center gap-1.5">
                  <Check className="size-3.5 text-ember" aria-hidden /> {t}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      <PromptMarquee />

      <div className="relative isolate overflow-hidden">
        <DotGrid gap={22} fade="y" className="-z-10 opacity-80" />
        <Glow className="top-24 -left-40 -z-10 h-[520px] w-[520px] opacity-40" />
        <Glow className="top-[55%] -right-48 -z-10 h-[560px] w-[560px] opacity-30" />

        <section id="how" className="scroll-mt-16">
          <div className="mx-auto w-full max-w-6xl px-4 pt-24 pb-20 sm:px-8 sm:pt-28">
            <SectionHeading
              index="01"
              eyebrow="How it works"
              title="From one sentence to something you can play."
              aside="No engine to install and nothing to configure. You talk, Smith builds."
            />
            <ol className="mt-14 grid gap-5 lg:grid-cols-3">
              <Step n={1} title="Describe" body="The world, the goal, what makes it hard. One sentence is enough to start.">
                <div className="w-full rounded-lg bg-card p-3 shadow-float">
                  <p className="text-ui leading-relaxed text-muted-foreground">
                    A knight crossing floating islands, collecting crystals before the sun sets.
                  </p>
                  <div className="mt-3 flex items-center justify-between">
                    <span className="flex items-center gap-1 text-caption text-muted-foreground">
                      <Kbd>Enter</Kbd> to forge
                    </span>
                    <span className="grid size-7 place-items-center rounded-md bg-ember text-ember-foreground shadow-key">
                      <ArrowUp className="size-4" />
                    </span>
                  </div>
                </div>
              </Step>
              <Step n={2} title="Shape" body="Smith asks what matters, then shows you a plan before writing a line of code.">
                <div className="w-full rounded-lg bg-card p-3 shadow-float">
                  <span className="label-meta flex items-center gap-1.5 text-muted-foreground">
                    <Spark size={7} className="text-ember" /> Game brief
                  </span>
                  <p className="mt-1.5 font-display text-xl">Floating Islands</p>
                  <dl className="mt-2 grid grid-cols-2 gap-2 text-caption">
                    <div>
                      <dt className="label-meta text-muted-foreground">Goal</dt>
                      <dd className="mt-0.5">Reach the castle by sunset</dd>
                    </div>
                    <div>
                      <dt className="label-meta text-muted-foreground">Feel</dt>
                      <dd className="mt-0.5">Calm, tense jumps</dd>
                    </div>
                  </dl>
                </div>
              </Step>
              <Step n={3} title="Play and iterate" body="Play it in the browser. Ask for changes. Every build is a version you can roll back.">
                <div className="w-full overflow-hidden rounded-lg bg-card shadow-float">
                  <div className="relative aspect-[16/8]">
                    <GameCover title="Floating Islands" seed={10} className="absolute inset-0" />
                    <GameStatusChip status="ready" version={3} className="absolute top-2 left-2" />
                  </div>
                  <p className="px-3 py-2.5 text-caption text-muted-foreground">&ldquo;Make the sentinels faster&rdquo; → v3</p>
                </div>
              </Step>
            </ol>
          </div>
        </section>

        <DottedRule label="Source" />

        <section>
          <div className="mx-auto grid w-full max-w-6xl gap-12 px-4 py-24 sm:px-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:items-center lg:gap-16">
            <div>
              <SectionHeading index="02" eyebrow="Not a demo reel" title="Real code you own." />
              <p className="mt-5 max-w-md text-body leading-relaxed text-muted-foreground">
                Every game is a real three.js project built on a shared runtime. Smith edits the files you can read, so changes
                are targeted, not regenerated from scratch.
              </p>
              <ul className="mt-9 flex flex-col divide-y divide-hairline border-y border-hairline text-sm">
                {FEATURES.map(({ icon: Icon, title, body }) => (
                  <li key={title} className="group flex items-center gap-4 py-4">
                    <span className="grid size-9 shrink-0 place-items-center rounded-md border border-border bg-card transition-colors duration-150 group-hover:border-ember/40">
                      <Icon className="size-4 text-muted-foreground transition-colors duration-150 group-hover:text-ember-text" />
                    </span>
                    <span>
                      <span className="block font-medium">{title}</span>
                      <span className="text-muted-foreground">{body}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
            <figure className="relative isolate">
              <div aria-hidden className="absolute -inset-8 -z-10">
                <DotGrid gap={14} fade="radial" className="text-ember opacity-70" />
              </div>
              <div className="overflow-hidden rounded-xl border border-border bg-card shadow-float">
                <figcaption className="flex items-center gap-3 border-b border-hairline bg-surface/60 px-4 py-2.5">
                  <span aria-hidden className="flex gap-1.5">
                    <span className="size-2.5 rounded-full bg-border" />
                    <span className="size-2.5 rounded-full bg-border" />
                    <span className="size-2.5 rounded-full bg-border" />
                  </span>
                  <span className="font-mono text-ui">src/main.ts</span>
                  <span className="ml-auto flex items-center gap-1.5 text-caption text-muted-foreground">
                    <Spark size={7} className="text-ember" /> Written by Smith
                  </span>
                </figcaption>
                <pre
                  tabIndex={0}
                  role="region"
                  aria-label="Example game source code"
                  className="overflow-x-auto py-4 font-mono text-ui leading-[1.7] text-foreground"
                >
                  <code className="grid">
                    {snippet.map((line, i) => (
                      <span key={i} className="flex">
                        <span aria-hidden className="w-12 shrink-0 pr-4 text-right text-muted-foreground/50 tabular-nums select-none">
                          {i + 7}
                        </span>
                        <span className="pr-4 whitespace-pre">{line || " "}</span>
                      </span>
                    ))}
                  </code>
                </pre>
              </div>
            </figure>
          </div>
        </section>

        {showcase.length > 0 && (
          <>
            <DottedRule label="Showcase" />
            <section>
              <div className="mx-auto w-full max-w-6xl px-4 pt-24 pb-28 sm:px-8">
                <SectionHeading
                  index="03"
                  eyebrow="Forged with GameSmith"
                  title="Play a few."
                  aside="Each one started as a single sentence."
                />
                <ul className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                  {showcase.map((g) => (
                    <li key={g.id}>
                      <Link
                        href={`/play/${g.id}`}
                        className="group block overflow-hidden rounded-xl border border-border bg-card transition-[border-color,translate,box-shadow] duration-200 ease-forge hover:-translate-y-1 hover:border-foreground/20 hover:shadow-float"
                      >
                        <div className="relative overflow-hidden border-b border-hairline">
                          <GameCover
                            title={g.title}
                            seed={g.coverSeed}
                            className="aspect-[16/10] transition-transform duration-300 ease-forge group-hover:scale-[1.03]"
                          />
                        </div>
                        <div className="px-4 py-4">
                          <p className="flex items-center justify-between gap-3 font-medium">
                            {g.title}
                            <span className="inline-flex items-center gap-1 text-ui text-ember-text opacity-0 transition-[opacity,translate] duration-150 group-hover:translate-x-0.5 group-hover:opacity-100">
                              Play <ArrowRight className="size-3.5" />
                            </span>
                          </p>
                          <p className="mt-1 line-clamp-2 text-ui text-muted-foreground">{g.pitch}</p>
                        </div>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            </section>
          </>
        )}

        <DottedRule label="Pricing" />
        <Pricing />
      </div>

      <section data-header-tone="dark" className="dark relative isolate overflow-hidden bg-background text-foreground">
        <div className="absolute inset-0 -z-10">
          <DitherField scene="horizon" seed={3} pixel={3} palette={["--dither-ink", "--dither-mid", "--dither-paper"]} />
        </div>
        <DotGrid gap={24} fade="bottom" className="-z-10 h-1/2 opacity-50" />
        <Glow className="top-10 left-1/2 -z-10 h-[360px] w-[640px] -translate-x-1/2 opacity-60" />
        <div className="mx-auto w-full max-w-6xl px-4 pt-28 pb-[22vh] text-center sm:px-8">
          <p className="label-pixel inline-flex items-center gap-2 text-ember-text">
            <Spark size={14} /> Ready when you are
          </p>
          <h2 className="mx-auto mt-5 max-w-2xl font-display text-display-md text-balance sm:text-display-xl">
            Your first world is <em className="text-ember">one sentence away.</em>
          </h2>
          <ul className="mx-auto mt-7 flex max-w-lg flex-wrap justify-center gap-2 text-ui text-bone-300">
            {CLOSING_POINTS.map((t) => (
              <li key={t} className="flex items-center gap-1.5 rounded-sm border border-white/10 bg-night/50 px-2.5 py-1 backdrop-blur-sm">
                <Check className="size-3.5 text-ember" /> {t}
              </li>
            ))}
          </ul>
          <div className="mt-9 flex justify-center">
            <AuthCta />
          </div>
        </div>
        <SiteFooter />
      </section>
    </main>
  );
}

const FREE_SPARKS = PLANS[0].sparks.toLocaleString("en-US");

const HERO_POINTS = [`${FREE_SPARKS} free sparks every month`, "Plays in any browser", "You own the source"];

const CLOSING_POINTS = ["Free to start", "No game engine required", "Runs in the browser"];

const FEATURES: { icon: ComponentType<{ className?: string }>; title: string; body: string }[] = [
  { icon: History, title: "Versions", body: "Every build is saved. Restore any of them." },
  { icon: Code2, title: "Files", body: "Browse the exact source behind every version." },
  { icon: Share2, title: "Share", body: "Send a link. Friends play; your chat stays private." },
  { icon: KeyRound, title: "Your keys", body: "Plug in your own provider key and runs cost no sparks." },
];

function Step({ n, title, body, children }: { n: number; title: string; body: string; children: ReactNode }) {
  return (
    <li className="group flex flex-col overflow-hidden rounded-xl border border-border bg-card/80 backdrop-blur-sm transition-[border-color,translate,box-shadow] duration-200 ease-forge hover:-translate-y-0.5 hover:border-foreground/15 hover:shadow-float">
      <div className="relative isolate flex min-h-52 items-center border-b border-hairline bg-surface/70 px-6 py-8">
        <DotGrid gap={12} fade="radial" className="-z-10 opacity-90" />
        {children}
      </div>
      <div className="flex items-start gap-4 p-5">
        <span className="font-pixel text-sm text-ember-text tabular-nums">{String(n).padStart(2, "0")}</span>
        <div>
          <h3 className="font-medium">{title}</h3>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{body}</p>
        </div>
      </div>
    </li>
  );
}
