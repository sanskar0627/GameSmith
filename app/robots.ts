import type { MetadataRoute } from "next";

import { PRIVATE_PATHS } from "@/lib/seo/indexing";
import { absoluteUrl } from "@/lib/seo/site-url";

const NAMED_AGENTS = [
  "Googlebot",
  "Bingbot",
  "DuckDuckBot",
  "DuckAssistBot",
  "Amazonbot",
  "Applebot",
  "Applebot-Extended",
  "Google-Extended",
  "GPTBot",
  "OAI-SearchBot",
  "ChatGPT-User",
  "ClaudeBot",
  "Claude-SearchBot",
  "Claude-User",
  "anthropic-ai",
  "PerplexityBot",
  "Perplexity-User",
  "MistralAI-User",
  "CCBot",
  "Meta-ExternalAgent",
  "meta-externalagent",
];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: "*", allow: "/", disallow: PRIVATE_PATHS },
      { userAgent: NAMED_AGENTS, allow: "/", disallow: PRIVATE_PATHS },
    ],
    sitemap: absoluteUrl("/sitemap.xml"),
  };
}
