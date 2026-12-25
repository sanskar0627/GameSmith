import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "GameSmith",
    short_name: "GameSmith",
    description: "Describe a game in a sentence. GameSmith's agent designs it, builds it in real code, and hands you something to play.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#121110",
    theme_color: "#121110",
    lang: "en",
    dir: "ltr",
    categories: ["games", "developer", "productivity"],
    icons: [
      { src: "/icon.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/apple-icon.png", sizes: "180x180", type: "image/png", purpose: "any" },
      { src: "/favicon.ico", sizes: "any", type: "image/x-icon" },
    ],
  };
}
