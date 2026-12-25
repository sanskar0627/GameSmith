import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { clip, pageMetadata } from "@/lib/seo/metadata";
import { policyBySlug, policySections } from "@/lib/server/ship/privacy";

type Props = { params: Promise<{ slug: string }> };

const load = cache((slug: string) => policyBySlug(slug));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const policy = await load(slug);
  if (!policy) return { title: "Not found", robots: { index: false, follow: false } };
  return {
    ...pageMetadata({
      title: `${policy.appName} · Privacy and support`,
      description: clip(
        `Privacy policy and support contact for ${policy.appName}: what data the app collects, how it is used, and how to reach the developer for help.`,
        160,
      ),
      path: `/legal/${encodeURIComponent(slug)}`,
    }),
    robots: { index: false, follow: false },
  };
}

export default async function LegalPage({ params }: Props) {
  const policy = await load((await params).slug);
  if (!policy) notFound();
  const updated = policy.privacy.updatedAt ? new Date(policy.privacy.updatedAt) : null;

  return (
    <main id="main" className="spanned-right min-h-dvh bg-background text-foreground">
      <article className="mx-auto max-w-2xl px-5 py-14 sm:py-20">
        <p className="label-meta text-muted-foreground">Privacy policy</p>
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
                <p key={p} className="mt-2 text-body leading-relaxed text-foreground/90">
                  {p}
                </p>
              ))}
            </section>
          ))}
          {policy.privacy.extra && (
            <section>
              <h2 className="text-base font-semibold">More from the developer</h2>
              <p className="mt-2 whitespace-pre-line text-body leading-relaxed text-foreground/90">{policy.privacy.extra}</p>
            </section>
          )}
        </div>
        <section id="support" className="mt-14 border-t border-hairline pt-10">
          <p className="label-meta text-muted-foreground">Support</p>
          <h2 className="mt-2 font-display text-display-sm">Need help with {policy.appName}?</h2>
          <p className="mt-3 text-body leading-relaxed">
            Email <a className="text-ember-text underline underline-offset-4" href={`mailto:${policy.contactEmail}`}>{policy.contactEmail}</a> with your device model and what happened. Most answers arrive within a few days.
          </p>
          {policy.website && (
            <p className="mt-2 text-body">
              More at <a className="text-ember-text underline underline-offset-4" href={policy.website} rel="noopener noreferrer">{policy.website.replace(/^https:\/\//, "")}</a>.
            </p>
          )}
        </section>
      </article>
    </main>
  );
}
