import type { Metadata } from "next";

import { DRAWN_BOARDS, STORIES } from "@/components/architecture/boards";
import { buildDataBoard, TABLE_NOTES } from "@/components/architecture/boards/data";
import { Explorer } from "@/components/architecture/explorer";
import { readSchema } from "@/components/architecture/schema";
import { SITE } from "@/lib/site";
import { JsonLd } from "@/lib/seo/json-ld";
import { OPEN_GRAPH_IMAGE, pageMetadata } from "@/lib/seo/metadata";
import { breadcrumbNode, creatorNode, graph, organizationNode, SCHEMA_IDS } from "@/lib/seo/schema";
import { absoluteUrl } from "@/lib/seo/site-url";

const TITLE = "How GameSmith works inside";
const SOCIAL_TITLE = `${TITLE}: an interactive architecture map`;
const PAGE_TITLE = "How GameSmith Works: AI Agent, Sandboxes and Data Flows";
const DESCRIPTION =
  "Inside GameSmith: how the AI agent worker, Redis streams, gVisor game sandboxes, key encryption and the database fit together, with animated data flows.";
const PATH = "/architecture";

export const metadata: Metadata = pageMetadata({
  title: PAGE_TITLE,
  description: DESCRIPTION,
  path: PATH,
  socialTitle: SOCIAL_TITLE,
  type: "article",
  absoluteTitle: true,
});

const BOARDS = [...DRAWN_BOARDS, buildDataBoard(readSchema(), TABLE_NOTES)];

const STRUCTURED_DATA = graph(
  {
    "@type": "TechArticle",
    "@id": `${absoluteUrl(PATH)}#article`,
    headline: SOCIAL_TITLE,
    description: DESCRIPTION,
    url: absoluteUrl(PATH),
    mainEntityOfPage: absoluteUrl(PATH),
    inLanguage: "en",
    image: absoluteUrl(OPEN_GRAPH_IMAGE.url),
    proficiencyLevel: "Expert",
    author: creatorNode(),
    publisher: organizationNode(),
    isPartOf: { "@id": SCHEMA_IDS.website },
    about: [
      { "@id": SCHEMA_IDS.application, "@type": "WebApplication", name: SITE.name },
      ...BOARDS.map((board) => ({ "@type": "Thing", name: board.title, description: board.summary })),
    ],
  },
  breadcrumbNode(
    [
      { name: SITE.name, path: "/" },
      { name: "Architecture", path: PATH },
    ],
    `${absoluteUrl(PATH)}#breadcrumb`,
  ),
);

export default function ArchitecturePage() {
  return (
    <main id="main" className="flex flex-1 flex-col">
      <Explorer title={TITLE} boards={BOARDS} stories={STORIES} />
      <JsonLd data={STRUCTURED_DATA} />
    </main>
  );
}
