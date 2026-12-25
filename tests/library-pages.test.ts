import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { db } from "@/lib/db";
import { libraryQueryString, parseLibraryQuery, type LibraryQuery } from "@/lib/games/library";
import { BadCursorError, libraryCounts, likePattern, listLibraryPage } from "@/lib/server/games/library";

import { createGame, createUser } from "./support/factories";

const STATUSES = ["ready", "draft", "building", "error"] as const;

async function seed(n: number) {
  await createUser("user_lib");
  await createUser("user_other");
  const base = Date.UTC(2026, 10, 1);
  for (let i = 0; i < n; i++) {
    await createGame("user_lib", {
      title: i % 7 === 0 ? `Comet ${i}` : `Game ${String.fromCharCode(97 + (i % 26))}${i}`,
      pitch: i % 10 === 0 ? "Race through 100% neon" : "A quiet walk",
      genre: i % 3 === 0 ? "Racing" : "Puzzle",
      status: STATUSES[i % 4],
      createdAt: new Date(base + i * 60_000),
      updatedAt: new Date(base + ((i * 37) % n) * 60_000 + (i % 2 ? 0.5 : 0)),
    });
  }
  await db().execute(sql`update games set updated_at = updated_at + interval '123 microseconds' where title like 'Game b%'`);
  await createGame("user_other", { title: "Comet of someone else" });
  await createGame("user_lib", { title: "Comet deleted", deletedAt: new Date() });
}

async function everyPage(query: LibraryQuery, limit = 7) {
  const seen: string[] = [];
  let cursor: string | null = null;
  let pages = 0;
  do {
    const page = await listLibraryPage("user_lib", query, { cursor, limit });
    seen.push(...page.games.map((g) => g.id));
    cursor = page.nextCursor;
    pages++;
  } while (cursor && pages < 100);
  return seen;
}

async function expected(order: string, where = sql`true`) {
  const rows = await db().execute<{ id: string }>(
    sql`select id from games where owner_id = 'user_lib' and deleted_at is null and ${where} order by ${sql.raw(order)}`,
  );
  return rows.map((r) => r.id);
}

describe("library pages", () => {
  it("walks every sort page by page with no gaps or repeats", async () => {
    await seed(60);
    expect(await everyPage({ q: "", status: "all", sort: "updated" })).toEqual(await expected("updated_at desc, id desc"));
    expect(await everyPage({ q: "", status: "all", sort: "created" })).toEqual(await expected("created_at desc, id desc"));
    expect(await everyPage({ q: "", status: "all", sort: "name" })).toEqual(await expected("lower(title) asc, id asc"));
    const first = await listLibraryPage("user_lib", { q: "", status: "all", sort: "updated" });
    expect(first.games).toHaveLength(48);
    expect(first.nextCursor).not.toBeNull();
  });

  it("filters by status and searches title, pitch and genre on the server", async () => {
    await seed(60);
    expect(await everyPage({ q: "", status: "ready", sort: "updated" })).toEqual(await expected("updated_at desc, id desc", sql`status = 'ready'`));
    const comets = await everyPage({ q: "comet", status: "all", sort: "name" });
    expect(comets).toEqual(await expected("lower(title) asc, id asc", sql`title ilike '%comet%'`));
    expect(comets.length).toBe(9);
    expect(await everyPage({ q: "RACING", status: "error", sort: "created" })).toEqual(
      await expected("created_at desc, id desc", sql`genre = 'Racing' and status = 'error'`),
    );
    expect((await everyPage({ q: "100%", status: "all", sort: "updated" })).length).toBe(6);
    expect(await everyPage({ q: "_", status: "all", sort: "updated" })).toEqual([]);
  });

  it("counts live games by status and keeps other owners out", async () => {
    await seed(20);
    expect(await libraryCounts("user_lib")).toEqual({ all: 20, ready: 5, draft: 5, building: 5, error: 5 });
    const page = await listLibraryPage("user_lib", { q: "someone", status: "all", sort: "updated" });
    expect(page.games).toEqual([]);
  });

  it("refuses a cursor it didn't make", async () => {
    await seed(3);
    await expect(listLibraryPage("user_lib", { q: "", status: "all", sort: "updated" }, { cursor: "bm90IGpzb24" })).rejects.toBeInstanceOf(BadCursorError);
  });

  it("keeps paging correct when a game is edited between pages", async () => {
    await seed(30);
    const query: LibraryQuery = { q: "", status: "all", sort: "updated" };
    const first = await listLibraryPage("user_lib", query, { limit: 10 });
    const moved = (await expected("updated_at asc, id asc"))[0]!;
    await db().execute(sql`update games set updated_at = now() where id = ${moved}`);
    const rest: string[] = [];
    let cursor = first.nextCursor;
    while (cursor) {
      const page = await listLibraryPage("user_lib", query, { cursor, limit: 10 });
      rest.push(...page.games.map((g) => g.id));
      cursor = page.nextCursor;
    }
    const all = [...first.games.map((g) => g.id), ...rest];
    expect(new Set(all).size).toBe(all.length);
    expect(all).not.toContain(moved);
    expect(all.length).toBe(29);
  });
});

describe("library query parsing", () => {
  it("reads and writes the URL form", () => {
    expect(parseLibraryQuery({ q: "  neon   racer ", status: "ready", sort: "name" })).toEqual({ q: "neon racer", status: "ready", sort: "name" });
    expect(parseLibraryQuery({ status: "nope", sort: ["created", "x"] })).toEqual({ q: "", status: "all", sort: "created" });
    expect(libraryQueryString({ q: "neon", status: "all", sort: "updated" })).toBe("?q=neon");
    expect(libraryQueryString({ q: "", status: "all", sort: "updated" })).toBe("");
    expect(likePattern("50%_off\\")).toBe("%50\\%\\_off\\\\%");
  });
});

