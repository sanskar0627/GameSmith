import type { Metadata } from "next";

import { DRAWN_BOARDS, STORIES } from "@/components/architecture/boards";
import { buildDataBoard, TABLE_NOTES } from "@/components/architecture/boards/data";
import { Explorer } from "@/components/architecture/explorer";
import { readSchema } from "@/components/architecture/schema";
import { SITE } from "@/lib/site";

const TITLE = "How GameSmith works inside";
const SOCIAL_TITLE = `${TITLE}: an interactive architecture map`;
const DESCRIPTION =
  "An interactive map of GameSmith's real architecture: the Next.js server, the agent worker, Redis streams, per-game gVisor sandboxes, key encryption and the database, with animated data flows you can step through.";

export const metadata: Metadata = {
  title: { absolute: `${SOCIAL_TITLE} · GameSmith` },
  description: DESCRIPTION,
  alternates: { canonical: "/architecture" },
  openGraph: { type: "article", title: SOCIAL_TITLE, description: DESCRIPTION, url: "/architecture" },
  twitter: { card: "summary_large_image", title: SOCIAL_TITLE, description: DESCRIPTION },
};

// The data model board is read from lib/db/schema.ts at build time.
const BOARDS = [...DRAWN_BOARDS, buildDataBoard(readSchema(), TABLE_NOTES)];

const STRUCTURED_DATA = {
  "@context": "https://schema.org",
  "@type": "TechArticle",
  headline: SOCIAL_TITLE,
  description: DESCRIPTION,
  author: { "@type": "Person", name: SITE.creator.name, url: SITE.links[0].href },
  about: BOARDS.map((board) => ({ "@type": "Thing", name: board.title, description: board.summary })),
};

export default function ArchitecturePage() {
  return (
    <main id="main" className="flex flex-1 flex-col">
      <Explorer title={TITLE} boards={BOARDS} stories={STORIES} />
      <script
        type="application/ld+json"
        // Static, server-built JSON: no user input.
        dangerouslySetInnerHTML={{ __html: JSON.stringify(STRUCTURED_DATA).replace(/</g, "\\u003c") }}
      />
    </main>
  );
}
