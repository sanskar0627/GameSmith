import type { GameCard, GameStatus } from "./types";

export type LibraryFilter = "all" | GameStatus;
export type LibrarySort = "updated" | "created" | "name";

export const LIBRARY_FILTERS: readonly LibraryFilter[] = ["all", "ready", "building", "error", "draft"];
export const LIBRARY_SORTS: readonly LibrarySort[] = ["updated", "created", "name"];
export const LIBRARY_PAGE_SIZE = 48;
export const LIBRARY_QUERY_MAX = 100;

export type LibraryQuery = { q: string; status: LibraryFilter; sort: LibrarySort };

export type LibraryPage = { games: GameCard[]; nextCursor: string | null };

export type LibraryCounts = Record<LibraryFilter, number>;

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";

export function parseLibraryQuery(params: Record<string, string | string[] | undefined>): LibraryQuery {
  const status = one(params.status) as LibraryFilter;
  const sort = one(params.sort) as LibrarySort;
  return {
    q: one(params.q).replace(/\s+/g, " ").trim().slice(0, LIBRARY_QUERY_MAX),
    status: LIBRARY_FILTERS.includes(status) ? status : "all",
    sort: LIBRARY_SORTS.includes(sort) ? sort : "updated",
  };
}

export function libraryQueryString(query: LibraryQuery): string {
  const params = new URLSearchParams();
  if (query.q) params.set("q", query.q);
  if (query.status !== "all") params.set("status", query.status);
  if (query.sort !== "updated") params.set("sort", query.sort);
  const text = params.toString();
  return text ? `?${text}` : "";
}
