import * as fc from "fast-check";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { db } from "@/lib/db";
import { games, messages } from "@/lib/db/schema";
import { storableJson, storableText } from "@/lib/db/storable";

import { createGame, createUser } from "./support/factories";

const anyText = fc.string({ unit: "binary", maxLength: 40 });

describe("storable text", () => {
  it("is always well formed and free of NUL, and leaves clean text alone", async () => {
    await fc.assert(
      fc.property(anyText, (s) => {
        const out = storableText(s);
        expect(out.isWellFormed()).toBe(true);
        expect(out.includes("\u0000")).toBe(false);
        if (s.isWellFormed() && !s.includes("\u0000")) expect(out).toBe(s);
      }),
      { numRuns: 2000 },
    );
  });

  it("cleans JSON text only when it has to", async () => {
    await fc.assert(
      fc.property(fc.jsonValue({ maxDepth: 3 }), anyText, (value, extra) => {
        const json = JSON.stringify({ value, extra });
        const out = storableJson(json);
        expect(JSON.parse(out)).toEqual(JSON.parse(JSON.stringify({ value, extra: storableText(extra) }, (_k, v) => (typeof v === "string" ? storableText(v) : v))));
      }),
      { numRuns: 1000 },
    );
    const clean = JSON.stringify({ a: "plain", b: ["😀", "\\u0000 literal"] });
    expect(storableJson(clean)).toBe(clean);
  });

  it("lets Postgres store NUL bytes and lone surrogates in text and jsonb columns", async () => {
    await createUser("store_a");
    await fc.assert(
      fc.asyncProperty(anyText, async (s) => {
        const game = await createGame("store_a", { title: `t${s}` });
        const [row] = await db().select().from(games).where(eq(games.id, game.id));
        expect(row?.title).toBe(storableText(`t${s}`));
        const [message] = await db()
          .insert(messages)
          .values({ gameId: game.id, role: "user", parts: [{ type: "text", text: s }] })
          .returning();
        const [read] = await db().select().from(messages).where(eq(messages.id, message!.id));
        expect(read?.parts).toEqual([{ type: "text", text: storableText(s) }]);
      }),
      { numRuns: 60 },
    );
    const game = await createGame("store_a", { title: "a\u0000b\ud800" });
    expect(game.title).toBe("ab\ufffd");
  });
});

describe("text cleaning at the input edge", () => {
  it("cleanLine leaves one printable line and cleanText keeps newlines", async () => {
    const { cleanLine, cleanText } = await import("@/lib/text");
    await fc.assert(
      fc.property(anyText, (s) => {
        const line = cleanLine(s);
        expect(line.isWellFormed()).toBe(true);
        expect(/[\u0000-\u001f\u007f\u2028\u2029]/.test(line)).toBe(false);
        const text = cleanText(s);
        expect(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)).toBe(false);
        expect(text.split("\n").length).toBe(s.toWellFormed().split("\n").length);
      }),
      { numRuns: 2000 },
    );
  });
});
