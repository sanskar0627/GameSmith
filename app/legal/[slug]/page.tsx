import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { policyBySlug, policySections } from "@/lib/server/ship/privacy";

type Props = { params: Promise<{ slug: string }> };

const load = cache((slug: string) => policyBySlug(slug));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const policy = await load((await params).slug);
  return { title: policy ? `${policy.appName} · Privacy and support` : "Not found", robots: { index: false, follow: false } };
}

/**
 * Privacy policy and support page for a game's app, hosted by GameSmith so
 * the owner has the public URL both stores require. Plain and printable.
 */
export default async function LegalPage({ params }: Props) {
  const policy = await load((await params).slug);
  if (!policy) notFound();
  const updated = policy.privacy.updatedAt ? new Date(policy.privacy.updatedAt) : null;

  return (
    <main id="main" className="spanned-right min-h-dvh bg-background text-foreground">
      <article className="mx-auto max-w-2xl px-5 py-14 sm:py-20">
        <p className="label-pixel text-muted-foreground">Privacy policy</p>
        <h1 className="mt-2 font-display text-display-md sm:text-display-lg">{policy.appName}</h1>
        {updated && (
          <p className="mt-2 text-sm text-muted-foreground">
            Effective {updated.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" })}
          </p>
        )}
        <div className="mt-10 space-y-8">
          {policySections(policy).map((section) => (
            <section key={section.title}>
              <h2 className="text-base font-semibold">{section.title}</h2>
              {section.body.map((p) => (
                <p key={p} className="mt-2 text-[15px] leading-relaxed text-foreground/90">
                  {p}
                </p>
              ))}
            </section>
          ))}
          {policy.privacy.extra && (
            <section>
              <h2 className="text-base font-semibold">More from the developer</h2>
              <p className="mt-2 whitespace-pre-line text-[15px] leading-relaxed text-foreground/90">{policy.privacy.extra}</p>
            </section>
          )}
        </div>
        <section id="support" className="mt-14 border-t border-hairline pt-10">
          <p className="label-pixel text-muted-foreground">Support</p>
          <h2 className="mt-2 font-display text-display-sm">Need help with {policy.appName}?</h2>
          <p className="mt-3 text-[15px] leading-relaxed">
            Email <a className="text-ember-text underline underline-offset-4" href={`mailto:${policy.contactEmail}`}>{policy.contactEmail}</a> with your device model and what happened. Most answers arrive within a few days.
          </p>
          {policy.website && (
            <p className="mt-2 text-[15px]">
              More at <a className="text-ember-text underline underline-offset-4" href={policy.website} rel="noopener noreferrer">{policy.website.replace(/^https:\/\//, "")}</a>.
            </p>
          )}
        </section>
      </article>
    </main>
  );
}
