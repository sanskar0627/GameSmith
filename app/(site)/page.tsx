import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { currentUser } from "@clerk/nextjs/server";
import { ArrowUp, Check, Code2, History, Share2 } from "lucide-react";
import { MadeBy } from "@/components/brand/made-by";
import { Spark } from "@/components/brand/spark";
import { Wordmark } from "@/components/brand/wordmark";
import { DitherField } from "@/components/dither/dither-field";
import { GameCover } from "@/components/games/game-cover";
import { GameStatusChip } from "@/components/games/game-status";
import { AuthCta } from "@/components/landing/auth-cta";
import { LEGAL_LINKS } from "@/components/legal/legal-links";
import { Kbd } from "@/components/ui/kbd";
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
  const snippet = DEMO_FILES[0].content.split("\n").slice(6, 23).join("\n");

  return (
    <main id="main" className="flex flex-1 flex-col">
      <JsonLd data={HOME_STRUCTURED_DATA} />
      <section className="dark relative isolate overflow-hidden bg-background text-foreground">
        <div className="absolute inset-0 -z-10">
          <DitherField scene="dawn" seed={4} pixel={3} palette={NIGHT_PALETTE} />
        </div>
        <div className="mx-auto w-full max-w-6xl px-4 pt-[12vh] pb-[56vh] sm:px-8">
          <p className="label-pixel mb-5 flex items-center gap-2 text-ember-text">
            <Spark size={14} /> {user ? `Welcome back${user.firstName ? `, ${user.firstName}` : ""}` : "AI game forge"}
          </p>
          <h1 className="max-w-3xl font-display text-display-lg text-foreground sm:text-display-2xl">
            Describe a world. <em className="text-ember">We&rsquo;ll forge it.</em>
          </h1>
          <p className="mt-6 max-w-md text-body leading-relaxed text-bone-400">
            Type an idea. GameSmith designs it, builds it in real code, and hands you a playable 3D game you can keep shaping in
            conversation.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-4">
            <AuthCta />
            <a href="#how" className="text-sm text-bone-400 underline-offset-4 transition-colors hover:text-foreground hover:underline">
              See how it works
            </a>
          </div>
        </div>
      </section>

      <section id="how" className="scroll-mt-16 border-b border-hairline">
        <div className="mx-auto w-full max-w-6xl px-4 py-24 sm:px-8">
          <p className="label-pixel text-muted-foreground">How it works</p>
          <h2 className="mt-3 max-w-xl font-display text-display-md sm:text-display-lg">From one sentence to something you can play.</h2>
          <ol className="mt-12 grid gap-6 lg:grid-cols-3">
            <Step n={1} title="Describe" body="The world, the goal, what makes it hard. One sentence is enough to start.">
              <div className="rounded-lg border border-border bg-card p-3 shadow-float">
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
              <div className="rounded-lg border border-border bg-card p-3 shadow-float">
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
              <div className="overflow-hidden rounded-lg border border-border bg-card shadow-float">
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

      <section className="border-b border-hairline bg-surface">
        <div className="mx-auto grid w-full max-w-6xl gap-12 px-4 py-24 sm:px-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:items-center">
          <div>
            <p className="label-pixel text-muted-foreground">Not a demo reel</p>
            <h2 className="mt-3 font-display text-display-md sm:text-display-lg">Real code you own.</h2>
            <p className="mt-4 max-w-md text-body leading-relaxed text-muted-foreground">
              Every game is a real three.js project built on a shared runtime. Smith edits the files you can read, so changes
              are targeted, not regenerated from scratch.
            </p>
            <ul className="mt-8 flex flex-col gap-4 text-sm">
              {[
                { icon: History, title: "Versions", body: "Every build is saved. Restore any of them." },
                { icon: Code2, title: "Files", body: "Browse the exact source behind every version." },
                { icon: Share2, title: "Share", body: "Send a link. Friends play; your chat stays private." },
              ].map(({ icon: Icon, title, body }) => (
                <li key={title} className="flex gap-3">
                  <span className="grid size-8 shrink-0 place-items-center rounded-md border border-border bg-card">
                    <Icon className="size-4 text-muted-foreground" />
                  </span>
                  <span>
                    <span className="block font-medium">{title}</span>
                    <span className="text-muted-foreground">{body}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
          <figure className="overflow-hidden rounded-xl border border-border bg-card shadow-float">
            <figcaption className="flex items-center gap-2 border-b border-hairline px-4 py-2.5">
              <span className="font-mono text-ui">src/main.ts</span>
              <span className="ml-auto text-caption text-muted-foreground">Written by Smith</span>
            </figcaption>
            <pre
              tabIndex={0}
              role="region"
              aria-label="Example game source code"
              className="overflow-x-auto px-4 py-4 font-mono text-ui leading-[1.7] text-foreground"
            >
              <code>{snippet}</code>
            </pre>
          </figure>
        </div>
      </section>

      {showcase.length > 0 && (
        <section className="border-b border-hairline">
          <div className="mx-auto w-full max-w-6xl px-4 py-24 sm:px-8">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="label-pixel text-muted-foreground">Forged with GameSmith</p>
                <h2 className="mt-3 font-display text-display-md sm:text-display-lg">Play a few.</h2>
              </div>
              <p className="max-w-xs text-sm text-muted-foreground">Each one started as a single sentence.</p>
            </div>
            <ul className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {showcase.map((g) => (
                <li key={g.id}>
                  <Link
                    href={`/play/${g.id}`}
                    className="group block overflow-hidden rounded-xl border border-border bg-card transition-[border-color,translate] duration-200 ease-forge hover:-translate-y-0.5 hover:border-foreground/20"
                  >
                    <GameCover title={g.title} seed={g.coverSeed} className="aspect-[16/10]" />
                    <div className="px-4 py-3.5">
                      <p className="flex items-center justify-between font-medium">
                        {g.title}
                        <span className="text-ui text-ember-text opacity-0 transition-opacity group-hover:opacity-100">Play →</span>
                      </p>
                      <p className="mt-0.5 line-clamp-2 text-ui text-muted-foreground">{g.pitch}</p>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}

      <section className="dark relative isolate overflow-hidden bg-background text-foreground">
        <div className="absolute inset-0 -z-10">
          <DitherField scene="horizon" seed={3} pixel={3} palette={["--dither-ink", "--dither-mid", "--dither-paper"]} />
        </div>
        <div className="mx-auto w-full max-w-6xl px-4 pt-24 pb-[30vh] text-center sm:px-8">
          <h2 className="mx-auto max-w-2xl font-display text-display-md sm:text-display-xl">
            Your first world is <em className="text-ember">one sentence away.</em>
          </h2>
          <ul className="mx-auto mt-6 flex max-w-md flex-wrap justify-center gap-x-5 gap-y-2 text-ui text-bone-400">
            {["Free to start", "No game engine required", "Runs in the browser"].map((t) => (
              <li key={t} className="flex items-center gap-1.5">
                <Check className="size-3.5 text-ember" /> {t}
              </li>
            ))}
          </ul>
          <div className="mt-8 flex justify-center">
            <AuthCta />
          </div>
        </div>
        <footer className="border-t border-white/10 bg-night/80 backdrop-blur">
          <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-8 text-left sm:flex-row sm:items-end sm:justify-between sm:px-8">
            <div className="flex flex-col gap-3">
              <Wordmark height={15} />
              <MadeBy />
            </div>
            <nav aria-label="Site" className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
              {[{ href: "/architecture", label: "How GameSmith works inside" }, ...LEGAL_LINKS].map((link) => (
                <Link key={link.href} href={link.href} className="text-bone-400 underline-offset-4 transition-colors hover:text-foreground hover:underline">
                  {link.label}
                </Link>
              ))}
            </nav>
            <span className="text-caption text-muted-foreground">&copy; {new Date().getFullYear()} GameSmith</span>
          </div>
        </footer>
      </section>
    </main>
  );
}

function Step({ n, title, body, children }: { n: number; title: string; body: string; children: ReactNode }) {
  return (
    <li className="flex flex-col gap-5 rounded-xl border border-border bg-background p-5">
      <div className="flex items-start gap-3">
        <span className="grid size-7 shrink-0 place-items-center rounded-full bg-muted text-caption font-medium text-foreground tabular-nums">
          {n}
        </span>
        <div>
          <h3 className="font-medium">{title}</h3>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{body}</p>
        </div>
      </div>
      <div className="mt-auto">{children}</div>
    </li>
  );
}
