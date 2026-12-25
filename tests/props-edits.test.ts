import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { applyEdits, closestMatch, sliceLines } from "@/lib/server/agent/edits";
import { lineChange } from "@/lib/server/agent/tools";

const RUNS = { numRuns: 1500 };

const codeChar = fc.constantFrom("a", "b", "c", "x", "1", " ", "  ", "\t", "\n", "(", ")", "{", "}", ";", "'", '"', "é", "😀", "\\", "$&", "$1");
const code = fc.array(codeChar, { maxLength: 80 }).map((parts) => parts.join(""));
const token = fc.stringMatching(/^[a-z][a-z0-9_]{5,12}$/);
const anyString = fc.string({ unit: "binary", maxLength: 60 });

function count(haystack: string, needle: string): number {
  let n = 0;
  for (let i = haystack.indexOf(needle); i >= 0; i = haystack.indexOf(needle, i + 1)) n++;
  return n;
}

describe("applyEdits properties", () => {
  it("never throws, whatever the input", async () => {
    await fc.assert(
      fc.property(anyString, fc.array(fc.record({ find: anyString, replace: anyString, all: fc.option(fc.boolean(), { nil: undefined }) }), { maxLength: 4 }), (content, edits) => {
        const out = applyEdits(content, edits);
        if (out.ok) expect(typeof out.content).toBe("string");
        else expect(["empty", "noop", "not-found", "ambiguous"]).toContain(out.reason);
      }),
      RUNS,
    );
  });

  it("a unique exact find replaces just that span and nothing else", async () => {
    await fc.assert(
      fc.property(code, token, code, code, (before, find, after, replace) => {
        fc.pre(count(`${before}${find}${after}`, find) === 1 && find !== replace && !before.includes("\r") && !after.includes("\r") && !replace.includes("\r"));
        const out = applyEdits(`${before}${find}${after}`, [{ find, replace }]);
        expect(out).toMatchObject({ ok: true, replaced: 1, fuzzy: [] });
        if (out.ok) expect(out.content).toBe(`${before}${replace}${after}`);
      }),
      RUNS,
    );
  });

  it("all: true replaces every occurrence, literally (no $ patterns)", async () => {
    await fc.assert(
      fc.property(fc.array(code, { minLength: 2, maxLength: 5 }), token, code, (chunks, find, replace) => {
        fc.pre(find !== replace && chunks.every((c) => !c.includes(find)) && !chunks.join("").includes("\r") && !replace.includes("\r"));
        const content = chunks.join(find);
        fc.pre(count(content, find) === chunks.length - 1);
        const out = applyEdits(content, [{ find, replace, all: true }]);
        expect(out.ok).toBe(true);
        if (out.ok) {
          expect(out.content).toBe(chunks.join(replace));
          expect(out.replaced).toBe(chunks.length - 1);
        }
      }),
      RUNS,
    );
  });

  it("a find that appears twice is ambiguous and changes nothing", async () => {
    await fc.assert(
      fc.property(code, token, code, code, (a, find, b, c) => {
        fc.pre(!`${a}${b}${c}`.includes(find));
        const out = applyEdits(`${a}${find}${b}${find}${c}`, [{ find, replace: `${find}!` }]);
        expect(out).toMatchObject({ ok: false, reason: "ambiguous" });
      }),
      RUNS,
    );
  });

  it("edits are all or nothing: a later miss leaves the file untouched", async () => {
    await fc.assert(
      fc.property(code, token, code, (before, find, after) => {
        const content = `${before}${find}${after}`;
        fc.pre(count(content, find) === 1);
        const out = applyEdits(content, [{ find, replace: "changed" }, { find: "\u0001never-in-file\u0001", replace: "x" }]);
        expect(out).toMatchObject({ ok: false, editIndex: 1, reason: "not-found" });
      }),
      RUNS,
    );
  });

  it("whitespace-tolerant matching only touches the matched lines", async () => {
    await fc.assert(
      fc.property(
        fc.array(fc.stringMatching(/^[a-z(){};=]{1,12}$/), { minLength: 3, maxLength: 8 }),
        fc.nat(),
        fc.constantFrom("  ", "\t", "    "),
        (lines, pick, indent) => {
          fc.pre(new Set(lines).size === lines.length);
          const index = pick % lines.length;
          const content = lines.map((l) => `${indent}${l}`).join("\n");
          const find = `${lines[index]} `;
          fc.pre(lines[index]!.length >= 8 && count(content.replace(/\s+/g, " "), lines[index]!) === 1);
          const out = applyEdits(content, [{ find, replace: "REPLACED()" }]);
          expect(out.ok).toBe(true);
          if (out.ok) {
            const got = out.content.split("\n");
            expect(got).toHaveLength(lines.length);
            got.forEach((line, i) => expect(line).toBe(i === index ? `${indent}REPLACED()` : `${indent}${lines[i]}`));
          }
        },
      ),
      RUNS,
    );
  });

  it("keeps the line endings of lines it did not touch", async () => {
    await fc.assert(
      fc.property(fc.array(fc.tuple(fc.stringMatching(/^[a-z]{1,8}$/), fc.constantFrom("\n", "\r\n")), { minLength: 2, maxLength: 8 }), fc.nat(), (rows, pick) => {
        const words = rows.map(([w], i) => `${w}${i}`);
        const content = rows.map(([, eol], i) => `${words[i]}${eol}`).join("");
        const target = words[pick % words.length]!;
        fc.pre(count(content, target) === 1);
        const out = applyEdits(content, [{ find: target, replace: `${target}_x` }]);
        expect(out.ok).toBe(true);
        if (out.ok) expect(out.content).toBe(content.replace(target, `${target}_x`));
      }),
      RUNS,
    );
  });

  it("CRLF files stay CRLF when the edit spans lines", async () => {
    const out = applyEdits("one\r\ntwo\r\nthree\r\n", [{ find: "one\ntwo", replace: "uno\ndos" }]);
    expect(out).toMatchObject({ ok: true, content: "uno\r\ndos\r\nthree\r\n" });
  });
});

describe("closestMatch and sliceLines properties", () => {
  it("closestMatch points at real lines", async () => {
    await fc.assert(
      fc.property(code, code, (content, find) => {
        const near = closestMatch(content, find);
        if (!near) return;
        const total = content.split("\n").length;
        expect(near.from).toBeGreaterThanOrEqual(1);
        expect(near.to).toBeLessThanOrEqual(total);
        expect(near.from).toBeLessThanOrEqual(near.to);
      }),
      RUNS,
    );
  });

  it("sliceLines stays in range for any from/to", async () => {
    await fc.assert(
      fc.property(code, fc.option(fc.integer({ min: -5, max: 200 }), { nil: undefined }), fc.option(fc.integer({ min: -5, max: 200 }), { nil: undefined }), (content, from, to) => {
        const s = sliceLines(content, from, to);
        expect(s.from).toBeGreaterThanOrEqual(1);
        expect(s.to).toBeGreaterThanOrEqual(s.from);
        expect(s.to).toBeLessThanOrEqual(s.total);
        expect(content.includes(s.text)).toBe(true);
      }),
      RUNS,
    );
  });

  it("lineChange counts are never negative and are zero for identical text", async () => {
    await fc.assert(
      fc.property(code, code, (a, b) => {
        const c = lineChange(a, b);
        expect(c.added).toBeGreaterThanOrEqual(0);
        expect(c.removed).toBeGreaterThanOrEqual(0);
        expect(lineChange(a, a)).toEqual({ added: 0, removed: a === "" ? 0 : 0 });
      }),
      RUNS,
    );
  });
});
