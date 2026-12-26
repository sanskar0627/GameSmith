import Link from "next/link";
import type { ReactNode } from "react";

import { MadeBy } from "@/components/brand/made-by";
import { LEGAL_CONTACT_EMAIL, LEGAL_DOCUMENTS, LEGAL_EFFECTIVE_DATE, type LegalDocument } from "@/lib/legal/documents";

const EMAIL_PATTERN = new RegExp(`(${LEGAL_CONTACT_EMAIL.replace(/[.]/g, "\\.")})`);

function withLinks(text: string): ReactNode[] {
  return text.split(EMAIL_PATTERN).map((part, index) =>
    part === LEGAL_CONTACT_EMAIL ? (
      <a key={index} href={`mailto:${part}`} className="break-all text-ember-text underline underline-offset-4">
        {part}
      </a>
    ) : (
      part
    ),
  );
}

function formatDate(iso: string) {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });
}

export function LegalDocumentView({ document }: { document: LegalDocument }) {
  const other = LEGAL_DOCUMENTS.find((d) => d.path !== document.path);

  return (
    <main id="main" className="flex flex-1 flex-col bg-background text-foreground">
      <article className="mx-auto w-full max-w-2xl px-4 pt-8 pb-20 sm:px-6 sm:pt-14 lg:px-0">
        <header className="border-b border-hairline pb-8">
          <p className="label-meta text-muted-foreground">Legal</p>
          <h1 className="mt-2 font-display text-display-md sm:text-display-lg">{document.title}</h1>
          <p className="mt-3 text-caption text-muted-foreground">
            Effective <time dateTime={LEGAL_EFFECTIVE_DATE}>{formatDate(LEGAL_EFFECTIVE_DATE)}</time>
          </p>
          <p className="mt-6 text-body leading-relaxed text-foreground/90">{withLinks(document.intro)}</p>
        </header>

        <section aria-labelledby="in-short" className="mt-8 rounded-xl border border-border bg-card p-5 sm:p-6">
          <h2 id="in-short" className="label-meta text-muted-foreground">
            In short
          </h2>
          <ul className="mt-3 space-y-2">
            {document.summary.map((line) => (
              <li key={line} className="flex gap-3 text-body leading-relaxed">
                <span aria-hidden className="mt-[0.6em] size-1.5 shrink-0 bg-ember" />
                <span>{line}</span>
              </li>
            ))}
          </ul>
        </section>

        <nav aria-label="On this page" className="mt-10">
          <p className="label-meta text-muted-foreground">On this page</p>
          <ol className="mt-3 grid gap-x-6 gap-y-1.5 text-ui sm:grid-cols-2">
            {document.sections.map((section, index) => (
              <li key={section.id} className="flex gap-2">
                <span className="w-5 shrink-0 font-mono text-muted-foreground tabular-nums">{index + 1}</span>
                <a href={`#${section.id}`} className="text-foreground/90 underline-offset-4 transition-colors hover:text-foreground hover:underline">
                  {section.title}
                </a>
              </li>
            ))}
          </ol>
        </nav>

        <div className="mt-12 space-y-12">
          {document.sections.map((section, index) => (
            <section key={section.id} id={section.id} aria-labelledby={`${section.id}-title`} className="scroll-mt-20">
              <h2 id={`${section.id}-title`} className="flex items-baseline gap-3 font-display text-display-sm">
                <span className="font-mono text-ui text-muted-foreground tabular-nums">{String(index + 1).padStart(2, "0")}</span>
                {section.title}
              </h2>
              {section.paragraphs?.map((p) => (
                <p key={p} className="mt-4 text-body leading-relaxed text-foreground/90">
                  {withLinks(p)}
                </p>
              ))}
              {section.items && (
                <ul className="mt-4 space-y-3">
                  {section.items.map((item) => {
                    const entry = typeof item === "string" ? { lead: null, text: item } : item;
                    return (
                      <li key={entry.text} className="flex gap-3 text-body leading-relaxed text-foreground/90">
                        <span aria-hidden className="mt-[0.65em] size-1 shrink-0 bg-muted-foreground" />
                        <span>
                          {entry.lead && <strong className="font-medium text-foreground">{entry.lead}. </strong>}
                          {withLinks(entry.text)}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
              {section.after?.map((p) => (
                <p key={p} className="mt-4 text-body leading-relaxed text-foreground/90">
                  {withLinks(p)}
                </p>
              ))}
            </section>
          ))}
        </div>

        {other && (
          <p className="mt-16 border-t border-hairline pt-8 text-body text-muted-foreground">
            Also read our{" "}
            <Link href={other.path} className="text-ember-text underline underline-offset-4">
              {other.label.toLowerCase()}
            </Link>
            .
          </p>
        )}
      </article>
      <LegalFooter />
    </main>
  );
}

function LegalFooter() {
  return (
    <footer className="mt-auto border-t border-hairline bg-surface">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-8 sm:flex-row sm:items-end sm:justify-between sm:px-8">
        <MadeBy />
        <nav aria-label="Site" className="flex flex-wrap gap-x-5 gap-y-2 text-ui">
          {[
            { href: "/", label: "Home" },
            { href: "/architecture", label: "Architecture" },
            ...LEGAL_DOCUMENTS.map((d) => ({ href: d.path, label: d.label })),
          ].map((link) => (
            <Link key={link.href} href={link.href} className="text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline">
              {link.label}
            </Link>
          ))}
        </nav>
        <span className="text-caption text-muted-foreground">&copy; {new Date().getFullYear()} GameSmith</span>
      </div>
    </footer>
  );
}
