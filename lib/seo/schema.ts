import { getPlan } from "@/lib/billing/pricing";
import { SITE } from "@/lib/site";
import { absoluteUrl, SITE_URL } from "@/lib/seo/site-url";
import type { JsonLdData } from "@/lib/seo/json-ld";
import { SITE_DESCRIPTION, SITE_NAME } from "@/lib/seo/metadata";

export const SCHEMA_IDS = {
  website: `${SITE_URL}/#website`,
  organization: `${SITE_URL}/#organization`,
  creator: `${SITE_URL}/#creator`,
  application: `${SITE_URL}/#application`,
};

const linkHref = (id: "x" | "github" | "linkedin") => SITE.links.find((link) => link.id === id)?.href;

const repositoryUrl = linkHref("github");

const githubProfile = repositoryUrl ? repositoryUrl.split("/").slice(0, 4).join("/") : undefined;

const personLinks = [linkHref("x"), githubProfile, linkHref("linkedin")].filter((href): href is string => Boolean(href));

const repositoryLinks = [repositoryUrl].filter((href): href is string => Boolean(href));

export const APP_FEATURES = [
  "Describe a game in one sentence and an AI agent builds it",
  "The agent asks clarifying questions and shows a plan before writing code",
  "Real game code: Vite, three.js and Rapier physics, running in the browser",
  "Keep shaping the game in chat; the agent edits the files instead of regenerating them",
  "Genre templates for endless runners, kart racers and 3D platformers",
  "Every build is saved as a version you can roll back to",
  "Automated playtests in headless Chrome",
  "Live code editor and full source download as a zip",
  "Publish to a play page and share a link",
  "Publish to itch.io, Poki, CrazyGames, Discord, Telegram and YouTube Playables",
  "Android builds with Google Play uploads, and an Xcode project for the App Store",
  "Bring your own Anthropic, OpenAI, OpenRouter or Fal API keys",
];

export function creatorNode(): JsonLdData {
  return {
    "@type": "Person",
    "@id": SCHEMA_IDS.creator,
    name: SITE.creator.name,
    url: personLinks[0],
    sameAs: personLinks,
  };
}

export function organizationNode(): JsonLdData {
  return {
    "@type": "Organization",
    "@id": SCHEMA_IDS.organization,
    name: SITE_NAME,
    url: absoluteUrl("/"),
    logo: {
      "@type": "ImageObject",
      url: absoluteUrl("/icon.png"),
      width: 512,
      height: 512,
    },
    image: absoluteUrl("/opengraph-image.png"),
    description: SITE_DESCRIPTION,
    founder: { "@id": SCHEMA_IDS.creator },
    sameAs: repositoryLinks,
  };
}

export function websiteNode(): JsonLdData {
  return {
    "@type": "WebSite",
    "@id": SCHEMA_IDS.website,
    name: SITE_NAME,
    alternateName: "GameSmith AI game generator",
    url: absoluteUrl("/"),
    description: SITE_DESCRIPTION,
    inLanguage: "en",
    publisher: { "@id": SCHEMA_IDS.organization },
  };
}

export function applicationNode(): JsonLdData {
  const free = getPlan("free");
  return {
    "@type": "WebApplication",
    "@id": SCHEMA_IDS.application,
    name: SITE_NAME,
    url: absoluteUrl("/"),
    description:
      "GameSmith is an AI game creation platform that turns a one-sentence description into a playable 3D browser game. Its agent, Smith, asks clarifying questions, shows a plan, then writes real code (Vite, three.js and Rapier physics) and keeps editing it as you chat, with versions you can roll back, full source download and shareable play links.",
    applicationCategory: "GameApplication",
    applicationSubCategory: "AI game generator",
    operatingSystem: "Web browser",
    browserRequirements: "Requires JavaScript and WebGL",
    inLanguage: "en",
    image: absoluteUrl("/opengraph-image.png"),
    featureList: APP_FEATURES,
    isAccessibleForFree: free.priceMonthly === 0,
    offers: {
      "@type": "Offer",
      name: free.name,
      description: `Free to start, with ${free.sparks.toLocaleString("en-US")} sparks every month`,
      price: String(free.priceMonthly),
      priceCurrency: "USD",
      url: absoluteUrl("/"),
    },
    sameAs: repositoryLinks,
    creator: { "@id": SCHEMA_IDS.creator },
    author: { "@id": SCHEMA_IDS.creator },
    publisher: { "@id": SCHEMA_IDS.organization },
  };
}

export function breadcrumbNode(trail: { name: string; path: string }[], id?: string): JsonLdData {
  return {
    "@type": "BreadcrumbList",
    ...(id ? { "@id": id } : {}),
    itemListElement: trail.map((crumb, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: crumb.name,
      item: absoluteUrl(crumb.path),
    })),
  };
}

export function graph(...nodes: JsonLdData[]): JsonLdData {
  return { "@context": "https://schema.org", "@graph": nodes };
}
