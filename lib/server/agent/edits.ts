/**
 * Exact-match multi-edit, the agent's main way to change code. Pure.
 *
 * All edits apply to the file in order, against the result of the previous
 * edit, and either all succeed or nothing is written. Errors say exactly
 * what went wrong and, when the text only differs in whitespace or is
 * nearby, show the current text so the model can retry without re-reading
 * the whole file.
 */

export type Edit = { find: string; replace: string; all?: boolean };


const MAX_HINT_LINES = 12;

function lineOf(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

function squash(line: string): string {
  return line.replace(/\s+/g, " ").trim();
}

/**
 * Finds where `find` would match if whitespace were ignored, line by line.
 * Returns 1-based line numbers of the best window, or null.
 */
export function closestMatch(content: string, find: string): { from: number; to: number; exactLines: number } | null {
  const lines = content.split("\n");
  const needle = find.split("\n").map(squash);
  while (needle.length && !needle[0]) needle.shift();
  while (needle.length && !needle.at(-1)) needle.pop();
  if (needle.length === 0) return null;

  let best: { from: number; to: number; exactLines: number } | null = null;
  for (let i = 0; i + needle.length <= lines.length; i++) {
    let same = 0;
    for (let j = 0; j < needle.length; j++) if (squash(lines[i + j]!) === needle[j]) same++;
    if (same > 0 && (!best || same > best.exactLines)) best = { from: i + 1, to: i + needle.length, exactLines: same };
    if (same === needle.length) break;
  }
  // Only worth showing when at least half the lines agree.
  if (!best || best.exactLines * 2 < needle.length) return null;
  return best;
}

function excerpt(content: string, from: number, to: number): string {
  const lines = content.split("\n");
  const end = Math.min(to, from + MAX_HINT_LINES - 1);
  const shown = lines.slice(from - 1, end).map((l, i) => `${String(from + i).padStart(4)}| ${l}`);
  if (to > end) shown.push("    | ...");
  return shown.join("\n");
}

/** Why an edit didn't apply (tools.ts uses it to tailor guidance and the run's metrics count it). */
export type EditFailure = "empty" | "noop" | "not-found" | "ambiguous";

export type EditOutcome =
  | { ok: true; content: string; replaced: number; /** How non-exact matches were made, one line per edit that needed it. */ fuzzy: string[] }
  | { ok: false; error: string; editIndex: number; reason: EditFailure };

/** Collapses whitespace runs to one space; map[i] is the original offset of normalized char i. */
function normalize(text: string): { text: string; map: number[] } {
  let out = "";
  const map: number[] = [];
  let i = 0;
  while (i < text.length) {
    if (/\s/.test(text[i]!)) {
      const start = i;
      while (i < text.length && /\s/.test(text[i]!)) i++;
      out += " ";
      map.push(start);
    } else {
      out += text[i];
      map.push(i);
      i++;
    }
  }
  return { text: out, map };
}

function indexesOf(haystack: string, needle: string): number[] {
  const at: number[] = [];
  for (let i = haystack.indexOf(needle); i >= 0; i = haystack.indexOf(needle, i + 1)) at.push(i);
  return at;
}

/** Leading whitespace of the line containing offset, and of the first line of text. */
function indentAt(content: string, offset: number): string {
  const lineStart = content.lastIndexOf("\n", offset - 1) + 1;
  return /^[ \t]*/.exec(content.slice(lineStart))![0];
}

/**
 * Re-indents a replacement written for a find whose indentation was off:
 * every line moves by the difference between the file's and the find's indentation.
 */
function reindent(replace: string, findIndent: string, fileIndent: string): string {
  if (findIndent === fileIndent) return replace;
  const lines = replace.split("\n");
  return lines
    .map((line, i) => {
      if (i === 0) return line.replace(/^[ \t]*/, "");
      if (!line.trim()) return line;
      if (line.startsWith(findIndent)) return fileIndent + line.slice(findIndent.length);
      return fileIndent.length > findIndent.length ? fileIndent.slice(findIndent.length) + line : line.replace(/^[ \t]*/, (ws) => ws.slice(Math.min(ws.length, findIndent.length - fileIndent.length)));
    })
    .join("\n");
}

/** Lines copied from a numbered read or preview ("  12| code"): strip the numbers. */
function stripLineNumbers(text: string): string | null {
  const lines = text.split("\n");
  const numbered = /^\s*\d+\| ?/;
  if (!lines.filter((l) => l.trim()).every((l) => numbered.test(l))) return null;
  return lines.map((l) => l.replace(numbered, "")).join("\n");
}

/** Text a model double-escaped (JSON inside JSON): \\n, \\", \\t. */
function unescape(text: string): string | null {
  if (!/\\[nt"'\\]/.test(text)) return null;
  return text.replace(/\\(["'\\nt])/g, (_, c: string) => (c === "n" ? "\n" : c === "t" ? "\t" : c));
}

function straightQuotes(text: string): string | null {
  return /[\u2018\u2019\u201c\u201d]/.test(text) ? text.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"') : null;
}

type Match = { start: number; end: number; replace: string; how?: string } | { ambiguous: number[] } | null;

/**
 * Finds `find` in content: exactly first, then forgiving the usual model
 * slips (line-number prefixes, double escaping, curly quotes, whitespace and
 * indentation). A forgiving match must still be unique.
 */
function locate(content: string, find: string, replace: string): Match {
  const exact = indexesOf(content, find);
  if (exact.length === 1) return { start: exact[0]!, end: exact[0]! + find.length, replace };
  if (exact.length > 1) return { ambiguous: exact };

  const variants: { find: string; replace: string; how: string }[] = [];
  const numbered = stripLineNumbers(find);
  if (numbered !== null) variants.push({ find: numbered, replace: stripLineNumbers(replace) ?? replace, how: "line-number prefixes removed" });
  const unescaped = unescape(find);
  if (unescaped !== null) variants.push({ find: unescaped, replace: unescape(replace) ?? replace, how: "escaped characters unescaped" });
  const straight = straightQuotes(find);
  if (straight !== null) variants.push({ find: straight, replace: straightQuotes(replace) ?? replace, how: "curly quotes straightened" });
  for (const v of variants) {
    const at = indexesOf(content, v.find);
    if (at.length === 1) return { start: at[0]!, end: at[0]! + v.find.length, replace: v.replace, how: v.how };
  }

  // Whitespace-insensitive, on the original find and each variant.
  const haystack = normalize(content);
  for (const v of [{ find, replace, how: "" }, ...variants]) {
    const needle = normalize(v.find).text.trim();
    if (needle.length < 8) continue;
    const at = indexesOf(haystack.text, needle);
    if (at.length > 1) return { ambiguous: at.map((i) => haystack.map[i]!) };
    if (at.length === 1) {
      const start = haystack.map[at[0]!]!;
      const last = haystack.map[at[0]! + needle.length - 1]!;
      const findIndent = /^[ \t]*/.exec(v.find.replace(/^\n+/, ""))![0];
      const fileIndent = indentAt(content, start);
      return {
        start,
        end: last + 1,
        replace: reindent(v.replace.replace(/^\n+/, "").replace(/\s+$/, ""), findIndent, fileIndent),
        how: ["whitespace and indentation ignored", v.how].filter(Boolean).join(", "),
      };
    }
  }
  return null;
}

export function applyEdits(original: string, edits: Edit[]): EditOutcome {
  if (edits.length === 0) return { ok: false, error: "No edits given.", editIndex: 0, reason: "empty" };
  // Models sometimes copy CRLF files with LF; match on the file's own line endings.
  const crlf = original.includes("\r\n");
  let content = crlf ? original.replace(/\r\n/g, "\n") : original;
  let replaced = 0;
  const fuzzy: string[] = [];

  for (let i = 0; i < edits.length; i++) {
    const edit = edits[i]!;
    const find = edit.find.replace(/\r\n/g, "\n");
    const replace = edit.replace.replace(/\r\n/g, "\n");
    const label = edits.length > 1 ? `Edit ${i + 1} of ${edits.length}: ` : "";
    if (!find) return { ok: false, error: `${label}find is empty.`, editIndex: i, reason: "empty" };
    if (find === replace) return { ok: false, error: `${label}find and replace are identical.`, editIndex: i, reason: "noop" };

    if (edit.all) {
      const count = content.split(find).length - 1;
      if (count > 0) {
        content = content.split(find).join(replace);
        replaced += count;
        continue;
      }
    }
    const match = locate(content, find, replace);
    if (match === null) {
      const near = closestMatch(content, find);
      const hint = near
        ? ` The closest text is at lines ${near.from}-${near.to} (a few characters differ). It currently reads:\n${excerpt(content, near.from, near.to)}`
        : " Copy the text exactly from the file as it is now (it may have changed since you read it).";
      return { ok: false, error: `${label}the text to find is not in the file.${hint}`, editIndex: i, reason: "not-found" };
    }
    if ("ambiguous" in match) {
      const lines = match.ambiguous.slice(0, 4).map((at) => lineOf(content, at));
      return {
        ok: false,
        error: `${label}the text appears ${match.ambiguous.length} times (at lines ${lines.join(", ")}). Include more surrounding lines so it matches once, or set all: true.`,
        editIndex: i,
        reason: "ambiguous",
      };
    }
    content = content.slice(0, match.start) + match.replace + content.slice(match.end);
    replaced++;
    if (match.how) fuzzy.push(`${label || "Edit: "}matched with ${match.how}.`);
  }

  return { ok: true, content: crlf ? content.replace(/\n/g, "\r\n") : content, replaced, fuzzy };
}

/** Lines `from..to` (1-based, inclusive) with line numbers, for ranged reads. */
export function sliceLines(content: string, from?: number, to?: number): { text: string; from: number; to: number; total: number } {
  const lines = content.split("\n");
  const start = Math.max(1, Math.min(from ?? 1, lines.length));
  const end = Math.max(start, Math.min(to ?? lines.length, lines.length));
  return { text: lines.slice(start - 1, end).join("\n"), from: start, to: end, total: lines.length };
}

/**
 * Numbered excerpts of the edited regions (a few lines of context each), so
 * the agent can check its edit without re-reading the whole file.
 */
export function editPreview(content: string, edits: Edit[], context = 2, maxLines = 60): string {
  const lines = content.split("\n");
  const ranges: [number, number][] = [];
  for (const edit of edits) {
    const at = edit.replace ? content.indexOf(edit.replace.replace(/\r\n/g, "\n")) : -1;
    if (at < 0) continue;
    const first = content.slice(0, at).split("\n").length;
    const last = first + edit.replace.split("\n").length - 1;
    ranges.push([Math.max(1, first - context), Math.min(lines.length, last + context)]);
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const r of ranges) {
    const prev = merged.at(-1);
    if (prev && r[0] <= prev[1] + 1) prev[1] = Math.max(prev[1], r[1]);
    else merged.push([...r]);
  }
  const out: string[] = [];
  for (const [from, to] of merged) {
    if (out.length) out.push("    | ...");
    for (let n = from; n <= to && out.length < maxLines; n++) out.push(`${String(n).padStart(4)}| ${lines[n - 1]}`);
  }
  return out.join("\n");
}
