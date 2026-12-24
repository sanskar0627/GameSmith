import { createHash } from "node:crypto";

import type { FileEntry, FileMap } from "@/lib/workspace/plan";

export type { FileEntry, FileMap };

/**
 * The project's file map: one line per file, computed from the code itself
 * (no model call, no tokens). Injected into every run so the agent knows
 * what exists and what each module does without reading it.
 */

export function contentHash(text: string): string {
  return createHash("sha256").update(text).digest("base64url").slice(0, 12);
}

const SOURCE = /\.(m?[jt]sx?|css|html|glsl|vert|frag|json|md)$/;

function leadingComment(text: string): string | null {
  const block = /^\s*(?:\/\/[^\n]*\n\s*)*\/\*\*?([\s\S]*?)\*\//.exec(text);
  const lines = block
    ? block[1]!.split("\n").map((l) => l.replace(/^\s*\*\s?/, "").trim())
    : (/^\s*((?:\/\/[^\n]*\n\s*)+)/.exec(text)?.[1] ?? "").split("\n").map((l) => l.replace(/^\s*\/\/\s?/, "").trim());
  const first = lines.filter(Boolean).join(" ").split(/(?<=\.)\s/)[0];
  return first ? first.slice(0, 140) : null;
}

function exportsOf(text: string): string[] {
  const names = new Set<string>();
  const re = /export\s+(?:default\s+)?(?:async\s+)?(?:function\*?|class|const|let|var|type|interface|enum)\s+([A-Za-z_$][\w$]*)/g;
  for (const m of text.matchAll(re)) names.add(m[1]!);
  for (const m of text.matchAll(/export\s*\{([^}]+)\}/g)) {
    for (const piece of m[1]!.split(",")) {
      const name = piece.split(/\s+as\s+/).pop()?.trim();
      if (name) names.add(name);
    }
  }
  if (/export\s+\*\s+from/.test(text)) names.add("*");
  return [...names];
}

export function summarizeFile(path: string, text: string): FileEntry {
  const lines = text.split("\n").length;
  let summary = "";
  if (path.endsWith(".html")) {
    const title = /<title>([^<]*)<\/title>/i.exec(text)?.[1];
    summary = `HTML page${title ? ` "${title.trim()}"` : ""}`;
  } else if (path.endsWith(".json")) {
    summary = "JSON data";
  } else if (path.endsWith(".css")) {
    summary = leadingComment(text) ?? "Styles";
  } else {
    const comment = leadingComment(text);
    const names = exportsOf(text);
    const exported = names.length ? `exports ${names.slice(0, 8).join(", ")}${names.length > 8 ? ", ..." : ""}` : "";
    summary = [comment, exported].filter(Boolean).join("; ") || "No exports";
  }
  return { hash: contentHash(text), lines, summary: summary.slice(0, 200) };
}

export function isSummarizable(path: string): boolean {
  return SOURCE.test(path) && !path.startsWith("node_modules/") && path !== "package-lock.json";
}

/** Compact text form for the prompt: `path (N lines): summary`. Kit files collapse to one line. */
export function renderFileMap(map: FileMap, limit = 60): string {
  const paths = Object.keys(map).sort();
  const kit = paths.filter((p) => p.startsWith("src/kit/"));
  const rest = paths.filter((p) => !p.startsWith("src/kit/"));
  const lines = rest.slice(0, limit).map((p) => `- ${p} (${map[p]!.lines} lines): ${map[p]!.summary}`);
  if (rest.length > limit) lines.push(`- ... and ${rest.length - limit} more (use list_files)`);
  if (kit.length) lines.push(`- src/kit/ (${kit.length} files): the GameSmith kit, documented above. Read a kit file only to check a signature.`);
  return lines.join("\n");
}
