import type { Metadata } from "next";

import { Explorer } from "@/components/architecture/explorer";
import { readSchema } from "@/components/architecture/schema";
import { buildDataView } from "@/components/architecture/views/data";
import { DRAWN_VIEWS } from "@/components/architecture/views";
import { SITE } from "@/lib/site";

const TITLE = "How GameSmith works inside";
const SOCIAL_TITLE = `${TITLE}: an interactive architecture map`;
const DESCRIPTION =
  "An interactive map of GameSmith's real architecture: the Next.js app behind Caddy, the agent worker, Redis, per-game gVisor sandboxes, key encryption and the database, with guided tours you can step through.";

export const metadata: Metadata = {
  title: { absolute: `${SOCIAL_TITLE} · GameSmith` },
  description: DESCRIPTION,
  alternates: { canonical: "/architecture" },
  openGraph: { type: "article", title: SOCIAL_TITLE, description: DESCRIPTION, url: "/architecture" },
  twitter: { card: "summary_large_image", title: SOCIAL_TITLE, description: DESCRIPTION },
};

const VIEWS = [...DRAWN_VIEWS, buildDataView(readSchema())];

const STRUCTURED_DATA = {
  "@context": "https://schema.org",
  "@type": "TechArticle",
  headline: SOCIAL_TITLE,
  description: DESCRIPTION,
  author: { "@type": "Person", name: SITE.creator.name, url: SITE.links[0].href },
  about: VIEWS.map((view) => ({ "@type": "Thing", name: view.title, description: view.summary })),
};

export default function ArchitecturePage() {
  return (
    <main id="main" className="flex flex-1 flex-col">
      <Explorer title={TITLE} views={VIEWS} />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(STRUCTURED_DATA).replace(/</g, "\\u003c") }}
      />
    </main>
  );
}
