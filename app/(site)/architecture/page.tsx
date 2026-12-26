import type { Metadata } from "next";

import localFont from "next/font/local";

import { Architecture } from "@/components/architecture/architecture";
import { BRAINS } from "@/components/architecture/brains";
import { DATA } from "@/components/architecture/data";
import { SAFETY } from "@/components/architecture/safety";
import { drawBoard } from "@/components/architecture/sketch";
import { SYSTEM } from "@/components/architecture/system";
import { SITE } from "@/lib/site";
import { JsonLd } from "@/lib/seo/json-ld";
import { OPEN_GRAPH_IMAGE, pageMetadata } from "@/lib/seo/metadata";
import { breadcrumbNode, creatorNode, graph, organizationNode, SCHEMA_IDS } from "@/lib/seo/schema";
import { absoluteUrl } from "@/lib/seo/site-url";

import "./architecture.css";

const excalifont = localFont({ src: "./Excalifont.woff2", variable: "--font-excali", display: "swap" });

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

const BOARDS = [SYSTEM, BRAINS, SAFETY, DATA];
const SKETCHES = Object.fromEntries(BOARDS.map((board) => [board.id, drawBoard(board)]));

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
      ...BOARDS.map((board) => ({ "@type": "Thing", name: board.tab, description: board.summary })),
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
    <main id="main" className={`${excalifont.variable} flex flex-1 flex-col`}>
      <Architecture boards={BOARDS} sketches={SKETCHES} />
      <JsonLd data={STRUCTURED_DATA} />
    </main>
  );
}
