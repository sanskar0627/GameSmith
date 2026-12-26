import "server-only";

export class SandboxError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly reason?: "unreachable",
  ) {
    super(message);
    this.name = "SandboxError";
  }
}

export const REACHABILITY_TIMEOUT_MS = 1_500;

export type SandboxStatus =
  | { running: true; previewPath: string; startedAt: number; lastActive: number }
  | { running: false };

export type SandboxFile = { path: string; size: number; mtime: number };

export function encodePath(path: string): string {
  return path
    .split("/")
    .map((part) => encodeURIComponent(part))
    .join("/");
}

function isStaleSocket(error: unknown): boolean {
  const cause = (error as { cause?: { code?: string } } | undefined)?.cause;
  return cause?.code === "UND_ERR_SOCKET" || cause?.code === "ECONNRESET";
}

export class SandboxClient {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private async request(method: string, path: string, body?: BodyInit, timeoutMs = 90_000): Promise<Response> {
    const send = () =>
      this.fetchImpl(`${this.baseUrl.replace(/\/$/, "")}${path}`, {
        method,
        headers: { authorization: `Bearer ${this.token}` },
        body,
        cache: "no-store",
        signal: AbortSignal.timeout(timeoutMs),
      });
    let res: Response;
    try {
      res = await send();
    } catch (error) {
      if (!isStaleSocket(error)) throw new SandboxError(503, "The sandbox service is unreachable.", "unreachable");
      try {
        res = await send();
      } catch {
        throw new SandboxError(503, "The sandbox service is unreachable.", "unreachable");
      }
    }
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      throw new SandboxError(res.status, data.error ?? `Sandbox service error (${res.status})`);
    }
    return res;
  }

  private async json<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.request(method, path, body === undefined ? undefined : JSON.stringify(body));
    return (await res.json()) as T;
  }

  async reachable(timeoutMs = REACHABILITY_TIMEOUT_MS): Promise<boolean> {
    try {
      await this.fetchImpl(`${this.baseUrl.replace(/\/$/, "")}/healthz`, { cache: "no-store", signal: AbortSignal.timeout(timeoutMs) });
      return true;
    } catch {
      return false;
    }
  }

  status(gameId: string) {
    return this.json<SandboxStatus>("GET", `/v1/sandboxes/${gameId}`);
  }

  start(gameId: string, restore?: string) {
    return this.json<SandboxStatus>("POST", `/v1/sandboxes/${gameId}/start`, restore ? { restore } : {});
  }

  stop(gameId: string, snapshot = true) {
    return this.json<SandboxStatus>("POST", `/v1/sandboxes/${gameId}/stop`, { snapshot });
  }

  destroy(gameId: string) {
    return this.json<{ destroyed: boolean }>("DELETE", `/v1/sandboxes/${gameId}`);
  }

  snapshot(gameId: string, name: string) {
    return this.json<{ bytes: number }>("POST", `/v1/sandboxes/${gameId}/snapshots`, { name });
  }

  copySnapshot(from: string, to: string, names?: string[]) {
    return this.json<{ copied: boolean; names?: string[] }>("POST", "/v1/snapshots/copy", names ? { from, to, names } : { from, to });
  }

  async snapshotArchive(gameId: string, name: string): Promise<ReadableStream<Uint8Array>> {
    const res = await this.request("GET", `/v1/sandboxes/${gameId}/snapshots/${encodeURIComponent(name)}`);
    if (!res.body) throw new SandboxError(502, "Empty snapshot");
    return res.body;
  }

  async build(gameId: string): Promise<ReadableStream<Uint8Array>> {
    const res = await this.request("POST", `/v1/sandboxes/${gameId}/build`, undefined, 240_000);
    if (!res.body) throw new SandboxError(502, "Empty build");
    return res.body;
  }

  async listFiles(gameId: string): Promise<SandboxFile[]> {
    return (await this.json<{ files: SandboxFile[] }>("GET", `/v1/sandboxes/${gameId}/files`)).files;
  }

  async readFile(gameId: string, path: string): Promise<Uint8Array> {
    const res = await this.request("GET", `/v1/sandboxes/${gameId}/files/${encodePath(path)}`);
    return new Uint8Array(await res.arrayBuffer());
  }

  async writeFile(gameId: string, path: string, data: Uint8Array) {
    await this.request("PUT", `/v1/sandboxes/${gameId}/files/${encodePath(path)}`, data as BodyInit);
  }

  async deleteFile(gameId: string, path: string) {
    await this.request("DELETE", `/v1/sandboxes/${gameId}/files/${encodePath(path)}`);
  }

  async archive(gameId: string): Promise<ReadableStream<Uint8Array>> {
    const res = await this.request("GET", `/v1/sandboxes/${gameId}/archive`);
    if (!res.body) throw new SandboxError(502, "Empty archive");
    return res.body;
  }
}
