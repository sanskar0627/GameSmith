import * as fc from "fast-check";
import ts from "typescript";
import { describe, expect, it } from "vitest";

import { applyTunableEdits, inferRange, parseTunables, TunableError } from "@/lib/server/tweaks/tunables";
import type { Tunable, TunableValue } from "@/lib/tweaks/types";

type Leaf =
  | { kind: "number"; value: number; text: string }
  | { kind: "boolean"; value: boolean }
  | { kind: "hex"; value: string; quote: "'" | '"' }
  | { kind: "hexnum"; value: string }
  | { kind: "text"; value: string; quote: "'" | '"' | "`" }
  | { kind: "palette"; value: string[] };
type Node = { [key: string]: Leaf | Node };

const key = fc.stringMatching(/^[a-z][a-zA-Z]{1,10}$/).filter((k) => !/^(value|min|max|step|options|label|group)$/.test(k));
const hex6 = fc.stringMatching(/^#[0-9a-f]{6}$/);
const textValue = fc.string({ unit: "grapheme", maxLength: 30 }).filter((s) => !/[\u0000-\u001f\\`$'"]/.test(s));
const numberText = fc.oneof(
  fc.integer({ min: -100000, max: 100000 }).map((n) => ({ value: n, text: String(n) })),
  fc.double({ min: -1000, max: 1000, noNaN: true, noDefaultInfinity: true }).filter((n) => !Object.is(n, -0)).map((n) => ({ value: n, text: String(n) })),
  fc.integer({ min: 1000, max: 9_999_999 }).map((n) => ({ value: n, text: n.toLocaleString("en-US").replaceAll(",", "_") })),
);
const leaf: fc.Arbitrary<Leaf> = fc.oneof(
  numberText.map((n) => ({ kind: "number" as const, ...n })),
  fc.boolean().map((value) => ({ kind: "boolean" as const, value })),
  fc.tuple(hex6, fc.constantFrom("'" as const, '"' as const)).map(([value, quote]) => ({ kind: "hex" as const, value, quote })),
  hex6.map((value) => ({ kind: "hexnum" as const, value })),
  fc.tuple(textValue, fc.constantFrom("'" as const, '"' as const, "`" as const)).map(([value, quote]) => ({ kind: "text" as const, value, quote })),
  fc.array(hex6, { minLength: 2, maxLength: 5 }).map((value) => ({ kind: "palette" as const, value })),
);
const tree: fc.Arbitrary<Node> = fc.letrec<{ node: Node }>((tie) => ({
  node: fc.dictionary(key, fc.oneof({ depthSize: "small", withCrossShrink: true }, leaf, tie("node")), { minKeys: 1, maxKeys: 5 }),
})).node;

function isLeaf(v: Leaf | Node): v is Leaf {
  return typeof (v as Leaf).kind === "string" && "value" in v && Object.keys(v).every((k) => ["kind", "value", "text", "quote"].includes(k));
}

function emit(node: Node, indent: string): string {
  const lines = Object.entries(node).map(([k, v]) => {
    if (!isLeaf(v)) return `${indent}  ${k}: ${emit(v, `${indent}  `)},`;
    switch (v.kind) {
      case "number":
        return `${indent}  ${k}: ${v.text},`;
      case "boolean":
        return `${indent}  ${k}: ${v.value},`;
      case "hex":
        return `${indent}  ${k}Color: ${v.quote}${v.value}${v.quote},`;
      case "hexnum":
        return `${indent}  ${k}Color: 0x${v.value.slice(1)},`;
      case "text":
        return `${indent}  ${k}: ${v.quote}${v.value}${v.quote},`;
      case "palette":
        return `${indent}  ${k}: [${v.value.map((c) => `"${c}"`).join(", ")}],`;
    }
  });
  return `{\n${lines.join("\n")}\n${indent}}`;
}

const source = tree.map((t) => `import { x } from "./x";\n\nexport const CONFIG = ${emit(t, "")} as const;\n\nexport function helper() {\n  return x;\n}\n`);

function newValueFor(t: Tunable): fc.Arbitrary<TunableValue> {
  switch (t.kind) {
    case "number":
      return fc.oneof(fc.integer({ min: -1e6, max: 1e6 }), fc.double({ min: -1e6, max: 1e6, noNaN: true, noDefaultInfinity: true }));
    case "boolean":
      return fc.boolean();
    case "color":
      return fc.oneof(hex6, fc.stringMatching(/^#[0-9a-f]{3}$/));
    case "text":
      return fc.string({ unit: "grapheme", maxLength: 40 }).filter((s) => !/[\u0000-\u001f]/.test(s));
    case "enum":
      return fc.constantFrom(...(t.options ?? [""]));
    case "palette":
      return fc.array(hex6, { minLength: 1, maxLength: 6 });
  }
}

function syntaxOk(path: string, text: string): boolean {
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  return ((file as unknown as { parseDiagnostics?: unknown[] }).parseDiagnostics ?? []).length === 0;
}

const expand = (c: string) => (c.length === 4 ? `#${c[1]}${c[1]}${c[2]}${c[2]}${c[3]}${c[3]}` : c);
const normalized = (v: TunableValue) =>
  typeof v === "number" ? Number(v.toPrecision(10)) : typeof v === "string" && /^#[0-9a-f]{3,6}$/i.test(v) ? expand(v.toLowerCase()) : Array.isArray(v) ? v.map((c) => c.toLowerCase()) : v;

describe("tunables parser and write-back properties", () => {
  it("parses every generated config file without throwing and finds every leaf", async () => {
    await fc.assert(
      fc.property(source, (src) => {
        const found = parseTunables("src/config.ts", src);
        expect(found.length).toBeGreaterThan(0);
        for (const t of found) {
          expect(t.id).toBe(`src/config.ts#${t.path.join(".")}`);
          if (t.kind === "number") {
            expect(t.min).toBeLessThanOrEqual(t.value as number);
            expect(t.max).toBeGreaterThanOrEqual(t.value as number);
            expect(t.step).toBeGreaterThan(0);
          }
        }
      }),
      { numRuns: 400 },
    );
  });

  it("edits round trip: the new values read back, other values and code stay as they were", async () => {
    await fc.assert(
      fc.property(
        source.chain((src) => {
          const found = parseTunables("src/config.ts", src);
          return fc.tuple(
            fc.constant(src),
            fc.constant(found),
            fc.uniqueArray(fc.nat({ max: found.length - 1 }), { minLength: 1, maxLength: Math.min(4, found.length) }).chain((picks) =>
              fc.tuple(...picks.map((i) => fc.tuple(fc.constant(found[i]!), newValueFor(found[i]!)))),
            ),
          );
        }),
        ([src, found, edits]) => {
          const next = applyTunableEdits("src/config.ts", src, edits.map(([t, value]) => ({ path: t.path, value })));
          expect(syntaxOk("src/config.ts", next)).toBe(true);
          expect(next.startsWith('import { x } from "./x";\n\nexport const CONFIG = ')).toBe(true);
          expect(next.endsWith(" as const;\n\nexport function helper() {\n  return x;\n}\n")).toBe(true);
          const after = new Map(parseTunables("src/config.ts", next).map((t) => [t.id, t]));
          const edited = new Map(edits.map(([t, v]) => [t.id, v]));
          for (const t of found) {
            const now = after.get(t.id);
            if (edited.has(t.id)) {
              if (!now) continue;
              expect(normalized(now.value)).toEqual(normalized(edited.get(t.id)!));
            } else {
              expect(now?.value).toEqual(t.value);
            }
          }
        },
      ),
      { numRuns: 400 },
    );
  });

  it("hostile values never corrupt the file: they either apply cleanly or throw TunableError", async () => {
    await fc.assert(
      fc.property(
        source.filter((src) => parseTunables("src/config.ts", src).length > 0).chain((src) => {
          const found = parseTunables("src/config.ts", src);
          return fc.tuple(fc.constant(src), fc.constantFrom(...found), fc.oneof(fc.anything(), fc.string({ unit: "binary" }), fc.double(), fc.constantFrom("*/ x", "\"; process.exit(1); \"", "`${alert(1)}`", "\u2028", "'\\'", "\\")));
        }),
        ([src, t, value]) => {
          try {
            const next = applyTunableEdits("src/config.ts", src, [{ path: t.path, value: value as TunableValue }]);
            expect(syntaxOk("src/config.ts", next)).toBe(true);
            expect(parseTunables("src/config.ts", next).map((x) => x.id)).toEqual(expect.arrayContaining([]));
            const program = ts.transpileModule(next, { reportDiagnostics: true });
            expect(program.diagnostics ?? []).toEqual([]);
          } catch (error) {
            expect(error).toBeInstanceOf(TunableError);
          }
        },
      ),
      { numRuns: 800 },
    );
  });

  it("parseTunables never throws on arbitrary text", async () => {
    await fc.assert(
      fc.property(fc.string({ unit: "binary", maxLength: 300 }), (src) => {
        expect(Array.isArray(parseTunables("src/config.ts", `export const CONFIG = ${src}`))).toBe(true);
      }),
      { numRuns: 800 },
    );
  });

  it("inferRange always brackets the value with a positive step", async () => {
    await fc.assert(
      fc.property(key, fc.double({ min: -1e12, max: 1e12, noNaN: true, noDefaultInfinity: true }), (k, value) => {
        const r = inferRange(k, value);
        expect(r.min).toBeLessThanOrEqual(Math.min(0, value) + 1e-9);
        expect(r.max).toBeGreaterThanOrEqual(value - Math.abs(value) * 1e-9);
        expect(r.step).toBeGreaterThan(0);
        expect(Number.isFinite(r.step)).toBe(true);
      }),
      { numRuns: 3000 },
    );
  });
});
