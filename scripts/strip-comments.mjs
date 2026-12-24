import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { parse } from "@babel/parser";

const KEEP = [
  /^\s*eslint-(disable|enable)/,
  /^\s*@ts-(expect-error|ignore|nocheck|check)/,
  /^\/\s*<reference/,
  /^\s*webpack[A-Z]/,
  /^\s*@vite-ignore/,
  /^\s*#__PURE__/,
  /^\s*@__PURE__/,
  /^\s*istanbul ignore/,
  /^\s*v8 ignore/,
  /^\s*c8 ignore/,
];

const SCRIPT = new Set(["ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs"]);
const HASH = new Set(["sh", "py", "yml", "yaml", "properties"]);
const CLIKE = new Set(["gradle", "swift", "kts", "java", "kt"]);
const SKIP_DIRS = [/^node_modules\//, /\/node_modules\//, /^\.next\//, /^drizzle\/meta\//, /\.generated\.json$/];

function keepComment(value) {
  return KEEP.some((re) => re.test(value));
}

function removeRanges(text, ranges) {
  if (!ranges.length) return text;
  ranges.sort((a, b) => a.start - b.start);
  let out = "";
  let cursor = 0;
  for (const { start, end } of ranges) {
    if (start < cursor) continue;
    out += text.slice(cursor, start);
    cursor = end;
  }
  out += text.slice(cursor);
  return out;
}

function emptyJsxContainers(ast) {
  const found = [];
  const stack = [ast.program];
  while (stack.length) {
    const node = stack.pop();
    if (!node || typeof node !== "object") continue;
    if (Array.isArray(node)) {
      for (const child of node) stack.push(child);
      continue;
    }
    if (node.type === "JSXExpressionContainer" && node.expression?.type === "JSXEmptyExpression") {
      found.push({ start: node.start, end: node.end });
    }
    for (const key of Object.keys(node)) {
      if (key === "loc" || key === "leadingComments" || key === "trailingComments" || key === "innerComments") continue;
      const value = node[key];
      if (value && typeof value === "object") stack.push(value);
    }
  }
  return found;
}

function tidy(original, stripped) {
  let out = stripped.replace(/\n{3,}/g, "\n\n");
  if (!/^\n/.test(original)) out = out.replace(/^\n+/, "");
  return out;
}

function lineOnlyComment(text, start, end) {
  const lineStart = text.lastIndexOf("\n", start - 1) + 1;
  const lineEnd = text.indexOf("\n", end);
  const stop = lineEnd === -1 ? text.length : lineEnd;
  const head = text.slice(lineStart, start);
  const tail = text.slice(end, stop);
  if (/^\s*$/.test(head) && /^\s*$/.test(tail)) {
    return { start: lineStart, end: lineEnd === -1 ? stop : lineEnd + 1 };
  }
  if (/^\s*$/.test(tail)) {
    let s = start;
    while (s > lineStart && /[ \t]/.test(text[s - 1])) s--;
    return { start: s, end };
  }
  return { start, end };
}

function stripScript(path, text, ext) {
  const plugins = ext === "ts" || ext === "mts" || ext === "cts" ? ["typescript"] : ["typescript", "jsx"];
  const ast = parse(text, {
    sourceType: "unambiguous",
    plugins: [...plugins, "importAttributes", "decorators-legacy", "topLevelAwait"],
    errorRecovery: false,
    allowReturnOutsideFunction: true,
    allowAwaitOutsideFunction: true,
  });
  const ranges = [];
  const containers = /tsx|jsx/.test(ext) ? emptyJsxContainers(ast) : [];
  for (const c of ast.comments ?? []) {
    if (keepComment(c.value)) continue;
    const container = containers.find((box) => box.start < c.start && c.end < box.end);
    const range = container ?? { start: c.start, end: c.end };
    ranges.push(lineOnlyComment(text, range.start, range.end));
  }
  return ranges.length ? tidy(text, removeRanges(text, ranges)) : text;
}

function stripCss(text) {
  const ranges = [];
  let i = 0;
  let quote = null;
  while (i < text.length) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\") i += 2;
      else {
        if (ch === quote) quote = null;
        i++;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      i++;
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      const stop = end === -1 ? text.length : end + 2;
      const body = text.slice(i + 2, stop - 2);
      if (!/^!/.test(body)) ranges.push(lineOnlyComment(text, i, stop));
      i = stop;
      continue;
    }
    i++;
  }
  return ranges.length ? tidy(text, removeRanges(text, ranges)) : text;
}

function stripClike(text) {
  const ranges = [];
  let i = 0;
  let quote = null;
  while (i < text.length) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\") i += 2;
      else {
        if (ch === quote) quote = null;
        i++;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      i++;
      continue;
    }
    if (ch === "/" && text[i + 1] === "/") {
      const end = text.indexOf("\n", i);
      const stop = end === -1 ? text.length : end;
      ranges.push(lineOnlyComment(text, i, stop));
      i = stop;
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      const stop = end === -1 ? text.length : end + 2;
      ranges.push(lineOnlyComment(text, i, stop));
      i = stop;
      continue;
    }
    i++;
  }
  return ranges.length ? tidy(text, removeRanges(text, ranges)) : text;
}

function stripHashLines(text, { keepFirstShebang = true, dockerfile = false } = {}) {
  const lines = text.split("\n");
  const out = [];
  lines.forEach((line, index) => {
    const trimmed = line.trimStart();
    if (!trimmed.startsWith("#")) {
      out.push(line);
      return;
    }
    if (index === 0 && keepFirstShebang && trimmed.startsWith("#!")) return out.push(line);
    if (dockerfile && /^#\s*(syntax|escape|check)\s*=/i.test(trimmed)) return out.push(line);
    if (/^#\s*(shellcheck|noqa|type:|pylint|fmt:|-\*-)/.test(trimmed)) return out.push(line);
  });
  return tidy(text, out.join("\n"));
}

function stripSql(text) {
  const out = text
    .split("\n")
    .filter((line) => {
      const t = line.trimStart();
      return !t.startsWith("--") || t.startsWith("--> statement-breakpoint");
    })
    .join("\n");
  return tidy(text, out);
}

function stripXml(text) {
  const ranges = [];
  const re = /<!--[\s\S]*?-->/g;
  let m;
  while ((m = re.exec(text))) ranges.push(lineOnlyComment(text, m.index, m.index + m[0].length));
  return ranges.length ? tidy(text, removeRanges(text, ranges)) : text;
}

function kindOf(path) {
  const base = path.split("/").pop();
  if (base === "Dockerfile" || base.startsWith("Dockerfile.") || base.endsWith(".Dockerfile")) return "docker";
  if (base === "Caddyfile" || base.startsWith("Caddyfile.")) return "hash";
  if (base === ".dockerignore" || base === ".gitignore") return null;
  const ext = base.includes(".") ? base.split(".").pop().toLowerCase() : "";
  if (SCRIPT.has(ext)) return "script";
  if (ext === "css") return "css";
  if (HASH.has(ext)) return "hash";
  if (CLIKE.has(ext)) return "clike";
  if (ext === "sql") return "sql";
  if (ext === "xml" || ext === "html" || ext === "plist") return "xml";
  return null;
}

function strip(path, text) {
  const kind = kindOf(path);
  const ext = path.split(".").pop().toLowerCase();
  if (kind === "script") return stripScript(path, text, ext);
  if (kind === "css") return stripCss(text);
  if (kind === "hash") return stripHashLines(text);
  if (kind === "docker") return stripHashLines(text, { dockerfile: true });
  if (kind === "clike") return stripClike(text);
  if (kind === "sql") return stripSql(text);
  if (kind === "xml") return stripXml(text);
  return text;
}

const mode = process.argv.includes("--write") ? "write" : "check";
const only = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const files = (only.length ? only : execFileSync("git", ["ls-files"], { encoding: "utf8" }).split("\n"))
  .filter(Boolean)
  .filter((f) => !SKIP_DIRS.some((re) => re.test(f)))
  .filter((f) => kindOf(f));

let changed = 0;
const failures = [];
for (const file of files) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    continue;
  }
  let next;
  try {
    next = strip(file, text);
  } catch (error) {
    failures.push(`${file}: ${error.message}`);
    continue;
  }
  if (next !== text) {
    changed++;
    if (mode === "write") writeFileSync(file, next.endsWith("\n") || !text.endsWith("\n") ? next : `${next}\n`);
    else console.log(file);
  }
}
if (failures.length) {
  console.error(failures.join("\n"));
  process.exitCode = 2;
}
if (mode === "check" && changed) {
  console.error(`${changed} file(s) contain comments. Run: node scripts/strip-comments.mjs --write`);
  process.exitCode = 1;
} else {
  console.log(`${mode === "write" ? "stripped" : "checked"} ${files.length} files, ${changed} ${mode === "write" ? "changed" : "with comments"}`);
}
