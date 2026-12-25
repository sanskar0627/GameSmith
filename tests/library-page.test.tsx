import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { Library, LIBRARY_PAGE_SIZE } from "@/components/games/library";
import type { GameCard } from "@/lib/games/types";

function card(i: number): GameCard {
  const at = new Date(Date.UTC(2026, 11, 1, 0, 0, 0) - i * 3_600_000).toISOString();
  return {
    id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    title: `Game ${String(i).padStart(2, "0")}`,
    status: "ready",
    updatedAt: at,
    thumbnailUrl: null,
    pitch: "",
    genre: "",
    version: 1,
    createdAt: at,
    visibility: "private",
    coverSeed: i,
  } as GameCard;
}

describe("library", () => {
  it("shows one page of games and a button for the rest", () => {
    const games = Array.from({ length: LIBRARY_PAGE_SIZE + 6 }, (_, i) => card(i));
    const html = renderToStaticMarkup(<Library games={games} />);
    expect(html.match(/aria-label="Open Game \d+"/g)).toHaveLength(LIBRARY_PAGE_SIZE);
    expect(html).toContain(`Showing ${LIBRARY_PAGE_SIZE} of ${LIBRARY_PAGE_SIZE + 6}`);
    expect(html).toContain("Show 6 more");
  });

  it("has no more button when everything fits", () => {
    const html = renderToStaticMarkup(<Library games={[card(1), card(2)]} />);
    expect(html.match(/aria-label="Open Game \d+"/g)).toHaveLength(2);
    expect(html).not.toContain("more</button>");
  });

  it("uses pressed toggle buttons for the status filter", () => {
    const html = renderToStaticMarkup(<Library games={[card(1)]} />);
    expect(html).toContain('role="group" aria-label="Filter by status"');
    expect(html).toContain('aria-pressed="true"');
    expect(html).not.toContain('role="tab"');
  });
});
