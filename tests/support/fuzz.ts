import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

export type RouteModule = Record<string, unknown>;
export type RouteHandler = (request: Request, ctx: { params: Promise<Record<string, string | string[]>> }) => Promise<Response>;

export const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;

export function listRouteFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (name === "route.ts") out.push(full);
    }
  };
  walk(root);
  return out.sort();
}

export function routeSegments(file: string, root: string): string[] {
  return relative(root, file).split("/").slice(0, -1);
}

export function paramNames(segments: string[]): { name: string; catchAll: boolean }[] {
  return segments
    .map((s) => /^\[(\.\.\.)?([^\]]+)\]$/.exec(s))
    .filter((m): m is RegExpExecArray => !!m)
    .map((m) => ({ name: m[2]!, catchAll: !!m[1] }));
}

export const HOSTILE_STRINGS = [
  "",
  " ",
  "not-a-uuid",
  "00000000-0000-0000-0000-000000000000",
  "x".repeat(5000),
  "../../etc/passwd",
  "..",
  "%2e%2e%2f",
  "a\u0000b",
  "\ud800",
  "\udfff\ud800",
  "😀🎮🔥",
  "\u202eevil\u202c",
  "مرحبا",
  "<script>alert(1)</script>",
  "'; drop table games; --",
  "-1",
  "1e309",
  "NaN",
  "0x10",
  "999999999999999999999",
  "__proto__",
  "constructor",
];

export const HOSTILE_BODIES: { label: string; body: BodyInit | null; type?: string }[] = [
  { label: "empty", body: "" },
  { label: "broken json", body: "{" },
  { label: "null", body: "null" },
  { label: "array", body: "[]" },
  { label: "number", body: "42" },
  { label: "string", body: '"text"' },
  { label: "proto", body: '{"__proto__":{"admin":true},"constructor":{"prototype":{"x":1}}}' },
  { label: "nul in json", body: '{"text":"a\\u0000b","title":"a\\u0000b","kind":"prompt","value":"a\\u0000b","label":"a\\u0000b"}' },
  { label: "lone surrogate", body: '{"text":"a\\ud800b","title":"\\udfff","kind":"prompt","value":"\\ud800","label":"\\ud800"}' },
  { label: "rtl emoji", body: JSON.stringify({ text: "\u202e😀مرحبا", title: "🎮".repeat(500), kind: "prompt", label: "🔥" }) },
  { label: "deep nesting", body: "[".repeat(20000) + "]".repeat(20000) },
  { label: "huge", body: JSON.stringify({ text: "x".repeat(3_000_000), content: "y".repeat(3_000_000) }) },
  { label: "wrong types", body: JSON.stringify({ text: 1, kind: 2, title: [], version: "x", path: {}, value: { a: 1 }, edits: "no", files: 7, visibility: 9 }) },
  { label: "negative numbers", body: JSON.stringify({ version: -1, from: -5, to: 1e309, score: -1e308, value: Number.MAX_SAFE_INTEGER * 4 }) },
  { label: "form garbage", body: "------x\r\nContent-Disposition: form-data; name=\"file\"\r\n\r\n\u0000\r\n", type: "multipart/form-data; boundary=----y" },
  { label: "binary", body: new Uint8Array([0, 255, 254, 1, 2, 3, 0xc3, 0x28]), type: "application/octet-stream" },
];

export function looksLikeLeak(body: string): boolean {
  return /\n\s+at\s+\S+\s+\(|node_modules|\/home\/|ECONNREFUSED|PostgresError|invalid input syntax|violates|duplicate key|TypeError:|ReferenceError:/.test(body);
}

export async function readSome(response: Response, limit = 4096, timeoutMs = 1500): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  const deadline = Date.now() + timeoutMs;
  try {
    while (total < limit && Date.now() < deadline) {
      const next = await Promise.race([
        reader.read(),
        new Promise<{ done: true; value: undefined }>((resolve) => setTimeout(() => resolve({ done: true, value: undefined }), Math.max(1, deadline - Date.now()))),
      ]);
      if (next.done || !next.value) break;
      chunks.push(next.value);
      total += next.value.length;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return Buffer.concat(chunks).toString("utf8");
}
