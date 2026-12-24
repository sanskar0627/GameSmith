import type { GameVersion } from "./types";

/**
 * Browser-side calls to the game file and sandbox routes
 * (app/api/games/[gameId]/...). Every route checks ownership on the server;
 * these helpers only shape requests and turn error bodies into messages.
 */

export type FileEntry = { path: string; size: number; mtime: number };

export type SandboxView = { running: false } | { running: true; previewUrl: string; startedAt: string };

export class FilesApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    /** Machine-readable reason, e.g. "busy" while the agent is working on the game. */
    public readonly code?: string,
  ) {
    super(message);
    this.name = "FilesApiError";
  }
}

/** Encodes each path segment, keeping the slashes. */
function encodePath(path: string): string {
  return path.split("/").map(encodeURIComponent).join("/");
}

async function call(url: string, init?: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, { cache: "no-store", ...init });
  } catch {
    throw new FilesApiError(0, "You seem to be offline. Check your connection and try again.");
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
    throw new FilesApiError(res.status, body.error ?? `Request failed (${res.status})`, body.code);
  }
  return res;
}

const base = (gameId: string) => `/api/games/${encodeURIComponent(gameId)}`;

export async function startSandbox(gameId: string): Promise<SandboxView> {
  return (await call(`${base(gameId)}/sandbox`, { method: "POST" })).json();
}

export async function sandboxStatus(gameId: string): Promise<SandboxView> {
  return (await call(`${base(gameId)}/sandbox`)).json();
}

export async function listFiles(gameId: string): Promise<FileEntry[]> {
  return ((await (await call(`${base(gameId)}/files`)).json()) as { files: FileEntry[] }).files;
}

export async function readFile(gameId: string, path: string): Promise<Uint8Array> {
  return new Uint8Array(await (await call(`${base(gameId)}/files/${encodePath(path)}`)).arrayBuffer());
}

export async function writeFile(gameId: string, path: string, content: string): Promise<void> {
  await call(`${base(gameId)}/files/${encodePath(path)}`, { method: "PUT", body: content });
}

export async function deleteFile(gameId: string, path: string): Promise<void> {
  await call(`${base(gameId)}/files/${encodePath(path)}`, { method: "DELETE" });
}

export async function renameFile(gameId: string, from: string, to: string): Promise<string> {
  const res = await call(`${base(gameId)}/files/${encodePath(from)}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ to }),
  });
  return ((await res.json()) as { path: string }).path;
}

export function downloadUrl(gameId: string): string {
  return `${base(gameId)}/download`;
}

/** UTF-8 text, or null for binary files (images, audio) the editor can't show. */
export function decodeText(bytes: Uint8Array): string | null {
  if (bytes.includes(0)) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** Same limit as the server (lib/server/sandbox/service.ts). */
export const MAX_FILE_BYTES = 2 * 1024 * 1024;

/* --- Versions, publishing and runs (owner-only routes) -------------------- */


export type FileDiff = { path: string; status: "added" | "removed" | "changed"; added: number; removed: number };
export type VersionDetail = {
  version: GameVersion;
  files: { path: string; size: number }[];
  diff: { files: FileDiff[]; added: number; removed: number; changed: number } | null;
  comparedTo: number | null;
};
export type PublishInfo = {
  published: boolean;
  version: number | null;
  publishedAt: string | null;
  playPath: string;
  files: number;
  bytes: number;
  currentVersion: number;
};

const json = { "content-type": "application/json" };

export async function listVersions(gameId: string): Promise<GameVersion[]> {
  return ((await (await call(`${base(gameId)}/versions`)).json()) as { versions: GameVersion[] }).versions;
}

export async function saveVersion(gameId: string, label: string): Promise<GameVersion> {
  const res = await call(`${base(gameId)}/versions`, { method: "POST", headers: json, body: JSON.stringify({ label }) });
  return ((await res.json()) as { version: GameVersion }).version;
}

export async function versionDetail(gameId: string, version: number): Promise<VersionDetail> {
  return (await call(`${base(gameId)}/versions/${version}`)).json();
}

export async function readVersionFile(gameId: string, version: number, path: string): Promise<Uint8Array> {
  return new Uint8Array(await (await call(`${base(gameId)}/versions/${version}/files/${encodePath(path)}`)).arrayBuffer());
}

export async function restoreVersion(gameId: string, version: number): Promise<{ version: GameVersion; kept: GameVersion | null }> {
  return (await call(`${base(gameId)}/versions/${version}/restore`, { method: "POST" })).json();
}

export async function publishInfo(gameId: string): Promise<PublishInfo> {
  return (await call(`${base(gameId)}/publish`)).json();
}

export async function publish(gameId: string): Promise<PublishInfo> {
  return (await call(`${base(gameId)}/publish`, { method: "POST" })).json();
}

export async function unpublish(gameId: string): Promise<PublishInfo> {
  return (await call(`${base(gameId)}/publish`, { method: "DELETE" })).json();
}

export function playableDownloadUrl(gameId: string): string {
  return `${base(gameId)}/download?kind=build`;
}

/** The game's running agent run, if any. */
export async function activeRunId(gameId: string): Promise<string | null> {
  return ((await (await call(`${base(gameId)}/runs`)).json()) as { runId: string | null }).runId;
}
