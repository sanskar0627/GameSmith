import type { Metadata } from "next";
import { SITE } from "@/lib/site";

export const SITE_NAME = SITE.name;

export const SITE_TAGLINE = "GameSmith: describe a world, we'll forge it";

export const SITE_DESCRIPTION =
  "Describe a game in a sentence. GameSmith's agent designs it, builds it in real code, and hands you something to play.";

export const SHARE_IMAGE_ALT = "GameSmith: a pixel wordmark and the line \"Describe a world. We'll forge it.\" over a dithered ember landscape at dawn.";

export const OPEN_GRAPH_IMAGE = { url: "/opengraph-image.png", width: 1200, height: 630, type: "image/png", alt: SHARE_IMAGE_ALT };

export const TWITTER_IMAGE = { url: "/twitter-image.png", width: 1200, height: 630, type: "image/png", alt: SHARE_IMAGE_ALT };

export const SITE_KEYWORDS = [
  "AI game generator",
  "AI game maker",
  "AI 3D game maker",
  "text to game AI",
  "make a game with AI",
  "browser game maker",
  "no-code game maker",
  "three.js game generator",
  "vibe coding games",
  "AI game builder",
  "endless runner maker",
  "kart racer game maker",
  "3D platformer maker",
  "HTML5 game generator",
  "GameSmith",
];

type PageMetadataInput = {
  title: string;
  description: string;
  path: string;
  socialTitle?: string;
  type?: "website" | "article";
  absoluteTitle?: boolean;
};

export function pageMetadata({ title, description, path, socialTitle, type = "website", absoluteTitle = false }: PageMetadataInput): Metadata {
  const shareTitle = socialTitle ?? title;
  return {
    title: absoluteTitle ? { absolute: title } : title,
    description,
    alternates: { canonical: path },
    openGraph: {
      type,
      url: path,
      siteName: SITE_NAME,
      locale: "en_US",
      title: shareTitle,
      description,
      images: [OPEN_GRAPH_IMAGE],
    },
    twitter: {
      card: "summary_large_image",
      site: SITE.creator.xHandle,
      creator: SITE.creator.xHandle,
      title: shareTitle,
      description,
      images: [TWITTER_IMAGE],
    },
  };
}

export function clip(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:.]+$/, "")}…`;
}
