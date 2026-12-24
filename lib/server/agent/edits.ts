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

export type EditResult =
  | { ok: true; content: string; replaced: number }
  | { ok: false; error: string; editIndex: number };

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

export function applyEdits(original: string, edits: Edit[]): EditResult {
  if (edits.length === 0) return { ok: false, error: "No edits given.", editIndex: 0 };
  // Models sometimes copy CRLF files with LF; match on the file's own line endings.
  const crlf = original.includes("\r\n");
  let content = crlf ? original.replace(/\r\n/g, "\n") : original;
  let replaced = 0;

  for (let i = 0; i < edits.length; i++) {
    const edit = edits[i]!;
    const find = edit.find.replace(/\r\n/g, "\n");
    const replace = edit.replace.replace(/\r\n/g, "\n");
    const label = edits.length > 1 ? `Edit ${i + 1} of ${edits.length}: ` : "";
    if (!find) return { ok: false, error: `${label}find is empty.`, editIndex: i };
    if (find === replace) return { ok: false, error: `${label}find and replace are identical.`, editIndex: i };

    const count = content.split(find).length - 1;
    if (count === 0) {
      const near = closestMatch(content, find);
      const hint = near
        ? ` The closest text is at lines ${near.from}-${near.to} (whitespace or a few characters differ). It currently reads:\n${excerpt(content, near.from, near.to)}`
        : " Read the file again (or the lines around it) and copy the text exactly.";
      return { ok: false, error: `${label}the text to find is not in the file.${hint}`, editIndex: i };
    }
    if (count > 1 && !edit.all) {
      const first = lineOf(content, content.indexOf(find));
      const second = lineOf(content, content.indexOf(find, content.indexOf(find) + 1));
      return {
        ok: false,
        error: `${label}the text appears ${count} times (first at lines ${first} and ${second}). Include more surrounding lines so it matches once, or set all: true.`,
        editIndex: i,
      };
    }
    content = edit.all ? content.split(find).join(replace) : content.replace(find, () => replace);
    replaced += edit.all ? count : 1;
  }

  return { ok: true, content: crlf ? content.replace(/\n/g, "\r\n") : content, replaced };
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
