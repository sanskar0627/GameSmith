import ts from "typescript";

import type { Tunable, TunableEdit, TunableValue } from "@/lib/tweaks/types";

export const TUNABLE_FILE_NAMES = new Set(["config.ts", "theme.ts", "tunables.ts", "settings.ts"]);
export const DEFINE_TUNABLES = "defineTunables";
const MAX_TUNABLES_PER_FILE = 400;
const MAX_TEXT_LENGTH = 80;
const SKIPPED_TEXT_KEYS = /font|^id$|url|path|model|asset|^key$/i;
const COLOR_KEY = /colou?r|tint|sky|fog|sun|glow|accent|primary|secondary|background|ground|hemi|emissive|light|text|danger|good|coin|edge|stroke|panel|horizon|top|bottom/i;
const UNIT_KEY = /chance|ratio|opacity|alpha|probability|share|mix|blend|saturation|contrast|vignette|threshold|roughness|metalness|clouds|warmth/i;
const HEX_STRING = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

export class TunableError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "TunableError";
  }
}

export function isTunableCandidate(path: string): boolean {
  if (!/^src\/.+\.ts$/.test(path) || path.startsWith("src/kit/") || path.endsWith(".d.ts")) return false;
  return true;
}

function sourceFile(path: string, source: string): ts.SourceFile {
  return ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
}

function unwrap(node: ts.Expression): ts.Expression {
  let current = node;
  while (
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isParenthesizedExpression(current) ||
    ts.isTypeAssertionExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

function propertyName(name: ts.PropertyName): string | null {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) return name.text;
  return null;
}

function literalUnionOptions(node: ts.Expression): string[] | undefined {
  let current: ts.Expression = node;
  while (ts.isParenthesizedExpression(current)) current = current.expression;
  if (!ts.isAsExpression(current) && !ts.isSatisfiesExpression(current)) return undefined;
  const type = current.type;
  if (!ts.isUnionTypeNode(type)) return undefined;
  const options: string[] = [];
  for (const member of type.types) {
    if (!ts.isLiteralTypeNode(member) || !ts.isStringLiteral(member.literal)) return undefined;
    options.push(member.literal.text);
  }
  return options.length >= 2 ? options : undefined;
}

function numberOf(node: ts.Expression): number | null {
  if (ts.isNumericLiteral(node)) return Number(node.text.replaceAll("_", ""));
  if (ts.isPrefixUnaryExpression(node) && ts.isNumericLiteral(node.operand)) {
    const value = Number(node.operand.text.replaceAll("_", ""));
    if (node.operator === ts.SyntaxKind.MinusToken) return -value;
    if (node.operator === ts.SyntaxKind.PlusToken) return value;
  }
  return null;
}

function stringOf(node: ts.Expression): string | null {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  return null;
}

function booleanOf(node: ts.Expression): boolean | null {
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
  return null;
}

export function humanize(key: string): string {
  if (/^[a-z]{2}$/i.test(key)) return key.toUpperCase();
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function niceCeil(value: number): number {
  if (value <= 0) return 1;
  const exponent = Math.floor(Math.log10(value));
  const base = 10 ** exponent;
  for (const step of [1, 2, 2.5, 5, 10]) if (value <= step * base + 1e-9) return round(step * base);
  return round(10 * base);
}

function round(value: number): number {
  return Number(value.toPrecision(10));
}

const TINY = 1e-6;

function niceStep(span: number, integer: boolean): number {
  if (!(span > TINY) || !Number.isFinite(span)) return integer ? 1 : 0.01;
  if (integer && span >= 20) return 1;
  const raw = span / 200;
  const exponent = Math.floor(Math.log10(raw));
  const step = 10 ** exponent;
  const nice = raw / step < 2 ? step : raw / step < 5 ? 2 * step : 5 * step;
  return integer ? Math.max(1, round(nice)) : round(nice);
}

export function inferRange(key: string, value: number): { min: number; max: number; step: number } {
  const integer = Number.isInteger(value);
  if (/^fov$|fov$/i.test(key) && value > 10 && value < 170) return { min: 20, max: 120, step: 1 };
  if (UNIT_KEY.test(key) && value >= 0 && value <= 1) return { min: 0, max: 1, step: 0.01 };
  if (UNIT_KEY.test(key) && value > 1 && value <= 2) return { min: 0, max: 2, step: 0.01 };
  if (value === 0) return { min: 0, max: integer && !UNIT_KEY.test(key) ? 10 : 1, step: integer ? 0.1 : 0.01 };
  if (Math.abs(value) < TINY) return value < 0 ? { min: -1, max: 0, step: 0.01 } : { min: 0, max: 1, step: 0.01 };
  const magnitude = niceCeil(Math.abs(value) * (Math.abs(value) < 1 ? 3 : 2.5));
  const min = value < 0 ? -magnitude : 0;
  const max = value < 0 ? 0 : magnitude;
  const allIntegers = integer && Math.abs(value) >= 2;
  return { min, max, step: niceStep(max - min, allIntegers) };
}

function hexNumberColor(node: ts.Expression): string | null {
  if (!ts.isNumericLiteral(node) || !/^0x[0-9a-f]{6}$/i.test(node.getText())) return null;
  return `#${node.getText().slice(2).toLowerCase()}`;
}

type Spec = { min?: number; max?: number; step?: number; options?: string[]; label?: string; group?: string };

function readSpec(object: ts.ObjectLiteralExpression): { valueNode: ts.Expression; spec: Spec } | null {
  let valueNode: ts.Expression | null = null;
  const spec: Spec = {};
  for (const property of object.properties) {
    if (!ts.isPropertyAssignment(property)) return null;
    const key = propertyName(property.name);
    const initializer = unwrap(property.initializer);
    if (key === "value") valueNode = property.initializer;
    else if (key === "min" || key === "max" || key === "step") {
      const n = numberOf(initializer);
      if (n === null) return null;
      spec[key] = n;
    } else if (key === "options") {
      if (!ts.isArrayLiteralExpression(initializer)) return null;
      const options = initializer.elements.map((e) => stringOf(unwrap(e as ts.Expression)));
      if (options.some((o) => o === null)) return null;
      spec.options = options as string[];
    } else if (key === "label" || key === "group") {
      const text = stringOf(initializer);
      if (text === null) return null;
      spec[key] = text;
    } else return null;
  }
  return valueNode ? { valueNode, spec } : null;
}

type Walk = {
  file: string;
  out: Tunable[];
  inDefine: boolean;
};

function push(walk: Walk, tunable: Omit<Tunable, "id" | "file">) {
  if (walk.out.length >= MAX_TUNABLES_PER_FILE) return;
  walk.out.push({ ...tunable, id: `${walk.file}#${tunable.path.join(".")}`, file: walk.file });
}

function leaf(
  walk: Walk,
  key: string,
  node: ts.Expression,
  path: string[],
  livePath: string[],
  group: string,
  spec: Spec = {},
): boolean {
  const inner = unwrap(node);
  const label = spec.label ?? humanize(key);
  const at = { path, livePath, label, group: spec.group ?? group };
  const n = numberOf(inner);
  if (n !== null && Number.isFinite(n)) {
    const hex = hexNumberColor(inner);
    if (hex && (COLOR_KEY.test(key) || walk.inDefine)) {
      push(walk, { ...at, kind: "color", value: hex, colorFormat: "hex-number" });
      return true;
    }
    const inferred = inferRange(key, n);
    const min = spec.min ?? Math.min(inferred.min, n);
    const max = spec.max ?? Math.max(inferred.max, n);
    const step = spec.step ?? (spec.min !== undefined || spec.max !== undefined ? niceStep(max - min, Number.isInteger(n) && Math.abs(max - min) >= 20) : inferred.step);
    push(walk, { ...at, kind: "number", value: n, min, max, step });
    return true;
  }
  const b = booleanOf(inner);
  if (b !== null) {
    push(walk, { ...at, kind: "boolean", value: b });
    return true;
  }
  const s = stringOf(inner);
  if (s !== null) {
    const options = spec.options ?? literalUnionOptions(node);
    if (options && options.includes(s)) {
      push(walk, { ...at, kind: "enum", value: s, options });
      return true;
    }
    if (HEX_STRING.test(s)) {
      push(walk, { ...at, kind: "color", value: s.toLowerCase(), colorFormat: "hex-string" });
      return true;
    }
    if (s.length <= MAX_TEXT_LENGTH && !SKIPPED_TEXT_KEYS.test(key) && !s.includes("\n") && !/^rgba?\(/.test(s) && !/^[a-z0-9-]+\/[a-z0-9-]+$/.test(s)) {
      push(walk, { ...at, kind: "text", value: s });
      return true;
    }
    return false;
  }
  if (ts.isArrayLiteralExpression(inner)) {
    const elements = inner.elements.map((e) => unwrap(e as ts.Expression));
    const colors = elements.map((e) => stringOf(e));
    if (elements.length >= 2 && elements.length <= 12 && colors.every((c) => c !== null && HEX_STRING.test(c))) {
      push(walk, { ...at, kind: "palette", value: (colors as string[]).map((c) => c.toLowerCase()) });
      return true;
    }
    if (elements.length >= 1 && elements.length <= 4 && elements.every((e) => numberOf(e) !== null)) {
      elements.forEach((e, i) => {
        leaf(walk, key, e, [...path, String(i)], [...livePath, String(i)], group, { group: spec.group, label: `${label} ${i + 1}` });
      });
      return true;
    }
  }
  return false;
}

function walkObject(walk: Walk, object: ts.ObjectLiteralExpression, path: string[], livePath: string[], group: string, depth: number) {
  if (depth > 6) return;
  for (const property of object.properties) {
    if (!ts.isPropertyAssignment(property)) continue;
    const key = propertyName(property.name);
    if (key === null) continue;
    const childPath = [...path, key];
    const childLive = [...livePath, key];
    const inner = unwrap(property.initializer);
    if (ts.isObjectLiteralExpression(inner)) {
      const spec = walk.inDefine ? readSpec(inner) : null;
      if (spec) {
        leaf(walk, key, spec.valueNode, [...childPath, "value"], childLive, group, spec.spec);
        continue;
      }
      const childGroup = depth === 0 ? humanize(key) : group;
      const before = walk.out.length;
      walkObject(walk, inner, childPath, childLive, childGroup, depth + 1);
      if (depth > 0) {
        for (const t of walk.out.slice(before)) {
          if (t.path.length > childPath.length && !t.label.startsWith(humanize(key))) {
            t.label = `${humanize(key)} ${t.label.charAt(0).toLowerCase()}${t.label.slice(1)}`;
          }
        }
      }
      continue;
    }
    leaf(walk, key, property.initializer, childPath, childLive, group);
  }
}

function defineCall(node: ts.Expression): ts.ObjectLiteralExpression | null {
  const inner = unwrap(node);
  if (!ts.isCallExpression(inner)) return null;
  const callee = inner.expression;
  const name = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : null;
  if (name !== DEFINE_TUNABLES) return null;
  const arg = inner.arguments[0] ? unwrap(inner.arguments[0]) : null;
  return arg && ts.isObjectLiteralExpression(arg) ? arg : null;
}

function exportedConsts(file: ts.SourceFile): { name: string; initializer: ts.Expression }[] {
  const out: { name: string; initializer: ts.Expression }[] = [];
  for (const statement of file.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    if (!statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name) && declaration.initializer) {
        out.push({ name: declaration.name.text, initializer: declaration.initializer });
      }
    }
  }
  return out;
}

export function parseTunables(path: string, source: string): Tunable[] {
  const file = sourceFile(path, source);
  const base = path.split("/").pop() ?? path;
  const exports = exportedConsts(file);
  const byConvention = TUNABLE_FILE_NAMES.has(base) && !exports.some((e) => defineCall(e.initializer));
  const out: Tunable[] = [];
  for (const { name, initializer } of exports) {
    const defined = defineCall(initializer);
    if (defined) {
      walkObject({ file: path, out, inDefine: true }, defined, [name], [name], humanize(name === "tunables" ? "General" : name), 0);
      continue;
    }
    if (!byConvention) continue;
    const inner = unwrap(initializer);
    if (ts.isObjectLiteralExpression(inner)) {
      walkObject({ file: path, out, inDefine: false }, inner, [name], [name], humanize(name.toLowerCase()), 0);
    }
  }
  return out.map((t) => ({ ...t, group: t.group || "General" }));
}

export function mentionsTunables(source: string): boolean {
  return source.includes(`${DEFINE_TUNABLES}(`);
}

function findValueNode(file: ts.SourceFile, path: string[]): ts.Expression | null {
  const [exportName, ...rest] = path;
  const declaration = exportedConsts(file).find((d) => d.name === exportName);
  if (!declaration) return null;
  let node: ts.Expression = defineCall(declaration.initializer) ?? unwrap(declaration.initializer);
  for (const segment of rest) {
    const inner = unwrap(node);
    if (ts.isObjectLiteralExpression(inner)) {
      const property = inner.properties.find(
        (p): p is ts.PropertyAssignment => ts.isPropertyAssignment(p) && propertyName(p.name) === segment,
      );
      if (!property) return null;
      node = property.initializer;
    } else if (ts.isArrayLiteralExpression(inner) && /^\d+$/.test(segment)) {
      const element = inner.elements[Number(segment)];
      if (!element || ts.isSpreadElement(element) || ts.isOmittedExpression(element)) return null;
      node = element;
    } else return null;
  }
  return node;
}

function quote(value: string, original: ts.Expression): string {
  if (ts.isStringLiteral(original) && original.getText().startsWith("'")) {
    return `'${value.replace(/\\/g, "\\\\").replace(/'/g, "\\'").replace(/\r/g, "\\r").replace(/\n/g, "\\n")}'`;
  }
  return JSON.stringify(value);
}

function formatNumber(value: number): string {
  const rounded = round(value);
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

function replacement(node: ts.Expression, value: TunableValue): string {
  const inner = unwrap(node);
  const fail = () => {
    throw new TunableError(400, "That value doesn't fit this setting.");
  };
  if (numberOf(inner) !== null) {
    if (typeof value === "string" && HEX_STRING.test(value) && hexNumberColor(inner)) {
      return `0x${expandHex(value).slice(1)}`;
    }
    if (typeof value !== "number" || !Number.isFinite(value)) return fail();
    return formatNumber(value);
  }
  if (booleanOf(inner) !== null) {
    if (typeof value !== "boolean") return fail();
    return String(value);
  }
  if (stringOf(inner) !== null) {
    if (typeof value !== "string" || value.length > 200 || /[\u0000-\u001f]/.test(value)) return fail();
    const options = literalUnionOptions(node);
    if (options && !options.includes(value)) return fail();
    if (HEX_STRING.test(stringOf(inner) ?? "") && !HEX_STRING.test(value)) return fail();
    return quote(value, inner);
  }
  if (ts.isArrayLiteralExpression(inner)) {
    if (!Array.isArray(value) || value.length < 1 || value.length > 12 || value.some((c) => typeof c !== "string" || !HEX_STRING.test(c))) {
      return fail();
    }
    const elements = inner.elements.map((e) => unwrap(e as ts.Expression));
    const sample = elements[0];
    return `[${value.map((c) => (sample ? quote(c.toLowerCase(), sample) : JSON.stringify(c))).join(", ")}]`;
  }
  return fail();
}

function expandHex(hex: string): string {
  const clean = hex.toLowerCase();
  if (clean.length === 4) return `#${clean[1]}${clean[1]}${clean[2]}${clean[2]}${clean[3]}${clean[3]}`;
  return clean;
}

function readBack(node: ts.Expression): TunableValue | null {
  const inner = unwrap(node);
  const hex = hexNumberColor(inner);
  if (hex) return hex;
  const n = numberOf(inner);
  if (n !== null) return n;
  const b = booleanOf(inner);
  if (b !== null) return b;
  const s = stringOf(inner);
  if (s !== null) return s;
  if (ts.isArrayLiteralExpression(inner)) return inner.elements.map((e) => stringOf(unwrap(e as ts.Expression)) ?? "");
  return null;
}

function sameValue(a: TunableValue | null, b: TunableValue): boolean {
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => v === b[i]?.toLowerCase());
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) <= Math.abs(b) * 1e-9 + 1e-12;
  if (typeof a === "string" && typeof b === "string" && HEX_STRING.test(b)) return a.toLowerCase() === expandHex(b) || a.toLowerCase() === b.toLowerCase();
  return a === b;
}

export function applyTunableEdits(path: string, source: string, edits: Pick<TunableEdit, "path" | "value">[]): string {
  if (edits.length === 0) return source;
  const file = sourceFile(path, source);
  const splices: { start: number; end: number; text: string }[] = [];
  for (const edit of edits) {
    const node = findValueNode(file, edit.path);
    if (!node) throw new TunableError(404, `Couldn't find ${edit.path.join(".")} in ${path}. Reload the panel.`);
    const target = unwrap(node);
    const start = target.getStart(file);
    const end = target.getEnd();
    if (splices.some((s) => start < s.end && end > s.start)) throw new TunableError(400, "Two changes touch the same value.");
    splices.push({ start, end, text: replacement(node, edit.value) });
  }
  splices.sort((a, b) => b.start - a.start);
  let next = source;
  for (const s of splices) next = next.slice(0, s.start) + s.text + next.slice(s.end);
  const check = sourceFile(path, next);
  const diagnostics = (check as unknown as { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics ?? [];
  if (diagnostics.length > 0) throw new TunableError(400, "That change would break the file, so it wasn't saved.");
  for (const edit of edits) {
    const node = findValueNode(check, edit.path);
    if (!node || !sameValue(readBack(node), edit.value)) throw new TunableError(400, "That change didn't apply cleanly, so it wasn't saved.");
  }
  return next;
}

export type NameLocation = { file: string; line: number };

export function locateName(files: { path: string; source: string }[], name: string, preferFile?: string): NameLocation | null {
  if (!name || name.length > 120) return null;
  const ordered = [...files].sort((a, b) => Number(b.path === preferFile) - Number(a.path === preferFile));
  const needles = [`"${name}"`, `'${name}'`, `\`${name}\``];
  for (const { path, source } of ordered) {
    if (path.startsWith("src/kit/")) continue;
    const lines = source.split("\n");
    const index = lines.findIndex((l) => needles.some((n) => l.includes(n)));
    if (index >= 0) return { file: path, line: index + 1 };
  }
  const tail = name.includes("/") ? name.split("/").pop() : null;
  return tail ? locateName(files, tail, preferFile) : null;
}
