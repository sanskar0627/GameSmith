import "server-only";

/**
 * A small typed client for Fal's queue API (fal.ai/docs/model-endpoints/queue).
 *
 *   POST https://queue.fal.run/<endpoint>        -> { request_id, status_url, response_url, cancel_url }
 *   GET  <status_url>                            -> { status: IN_QUEUE | IN_PROGRESS | COMPLETED, error?, error_type? }
 *   GET  <response_url>                          -> the model's output JSON
 *   PUT  <cancel_url>                            -> best effort cancel
 *
 * Auth is `Authorization: Key <key>`, sent only to the queue host. Output
 * files are downloaded without credentials, only from Fal's media hosts, with
 * a byte cap. Every call has a timeout; transient failures retry with
 * backoff. Nothing here knows about billing or the database.
 */

export type FalErrorCode =
  | "invalid-key"
  | "no-credit"
  | "rate-limited"
  | "safety"
  | "bad-input"
  | "timeout"
  | "canceled"
  | "failed"
  | "unavailable"
  | "too-large"
  | "bad-output";

export class FalError extends Error {
  constructor(
    public readonly code: FalErrorCode,
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = "FalError";
  }
}

export type FalDeps = {
  fetch?: typeof fetch;
  /** Queue origin. Tests point it at a fake. */
  queueUrl?: string;
  sleep?: (ms: number) => Promise<void>;
  /** First poll delay; later polls back off to 5 s. */
  pollMs?: number;
};

export type FalRunOptions = {
  key: string;
  signal?: AbortSignal;
  /** Whole request, queue wait included. */
  timeoutMs?: number;
  deps?: FalDeps;
};

export type FalFile = { url: string; content_type?: string; file_name?: string; file_size?: number };

const QUEUE_URL = "https://queue.fal.run";
const MAX_RETRIES = 3;
const REQUEST_TIMEOUT_MS = 30_000;

const sleepDefault = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function headers(key: string): Record<string, string> {
  return { authorization: `Key ${key}`, "content-type": "application/json", accept: "application/json" };
}

/** Fal's error bodies are `{ detail: string | [{ msg, type }] }` or `{ error, error_type }`. */
function detailOf(body: unknown): string {
  if (!body || typeof body !== "object") return "";
  const b = body as { detail?: unknown; error?: unknown; message?: unknown };
  if (typeof b.detail === "string") return b.detail;
  if (Array.isArray(b.detail)) {
    return b.detail
      .map((d) => (d && typeof d === "object" && "msg" in d ? String((d as { msg: unknown }).msg) : ""))
      .filter(Boolean)
      .join("; ");
  }
  if (typeof b.error === "string") return b.error;
  if (typeof b.message === "string") return b.message;
  return "";
}

function typeOf(body: unknown): string {
  if (!body || typeof body !== "object") return "";
  const b = body as { error_type?: unknown; detail?: unknown };
  if (typeof b.error_type === "string") return b.error_type;
  if (Array.isArray(b.detail)) {
    const first = b.detail[0] as { type?: unknown } | undefined;
    if (typeof first?.type === "string") return first.type;
  }
  return "";
}

const SAFETY = /(content[_ ]policy|nsfw|safety|unsafe|moderation|inappropriate|not allowed)/i;

/** Maps an HTTP failure from Fal to a code the app can explain. */
export function classifyFalFailure(status: number, body: unknown): FalError {
  const detail = detailOf(body).slice(0, 300);
  const type = typeOf(body);
  if (SAFETY.test(type) || SAFETY.test(detail)) {
    return new FalError("safety", "Fal's safety filter refused this request. Describe it differently.", status);
  }
  if (status === 401) return new FalError("invalid-key", "Fal rejected the API key.", status);
  if (status === 402 || /balance|exhausted|insufficient|billing|locked/i.test(detail)) {
    return new FalError("no-credit", "The Fal account is out of credit.", status);
  }
  if (status === 403) return new FalError("invalid-key", "Fal refused the API key for this model.", status);
  if (status === 429) return new FalError("rate-limited", "Fal is rate limiting requests. Try again in a minute.", status);
  if (status === 400 || status === 422) return new FalError("bad-input", `Fal could not use the request${detail ? `: ${detail}` : "."}`, status);
  if (status >= 500) return new FalError("unavailable", "Fal is having trouble right now. Try again soon.", status);
  return new FalError("failed", `Fal answered ${status}${detail ? `: ${detail}` : ""}`, status);
}

const RETRYABLE = new Set([429, 502, 503, 504]);

/** Only Fal's own queue host may receive the key. */
function assertQueueUrl(raw: unknown, queueOrigin: string): string {
  if (typeof raw !== "string") throw new FalError("bad-output", "Fal returned no queue URL.");
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new FalError("bad-output", "Fal returned an invalid queue URL.");
  }
  if (url.origin !== new URL(queueOrigin).origin) throw new FalError("bad-output", "Fal returned a queue URL on another host.");
  return url.toString();
}

function combine(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

async function readJson(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { detail: text.slice(0, 300) };
  }
}

/**
 * One HTTP call with retries for transient failures. `idempotent` calls
 * (GETs) also retry network errors; a submit only retries answers that say
 * the request was not accepted (429, 502 to 504), so nothing is queued twice.
 */
async function call(
  method: "GET" | "POST" | "PUT",
  url: string,
  key: string,
  body: unknown,
  overall: AbortSignal,
  deps: FalDeps,
): Promise<unknown> {
  const f = deps.fetch ?? fetch;
  const sleep = deps.sleep ?? sleepDefault;
  const idempotent = method !== "POST";
  let lastError: FalError | null = null;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    if (attempt > 0) await sleep(Math.min(8_000, 500 * 2 ** (attempt - 1)));
    if (overall.aborted) throw abortError(overall);
    let res: Response;
    try {
      res = await f(url, {
        method,
        headers: headers(key),
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.any([overall, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
        redirect: "error",
      });
    } catch (error) {
      if (overall.aborted) throw abortError(overall);
      lastError = new FalError("unavailable", "Could not reach Fal.");
      if (!idempotent) throw lastError;
      void error;
      continue;
    }
    if (res.ok) return readJson(res);
    const parsed = await readJson(res);
    lastError = classifyFalFailure(res.status, parsed);
    if (!RETRYABLE.has(res.status) || lastError.code === "safety") throw lastError;
  }
  throw lastError ?? new FalError("unavailable", "Could not reach Fal.");
}

function abortError(signal: AbortSignal): FalError {
  const reason = signal.reason as { name?: string } | undefined;
  if (reason?.name === "TimeoutError") return new FalError("timeout", "Fal took too long to make this asset.");
  return new FalError("canceled", "Stopped.");
}

type QueueStatus = { status?: string; error?: unknown; error_type?: unknown; queue_position?: number };

/**
 * Runs one Fal request through the queue and returns its output. Throws a
 * FalError with a code for every failure. On timeout or abort the request is
 * canceled at Fal (best effort) so it isn't billed when it hasn't started.
 */
export async function falRun<T>(endpoint: string, input: Record<string, unknown>, options: FalRunOptions): Promise<{ requestId: string; output: T }> {
  if (!options.key) throw new FalError("invalid-key", "No Fal API key.");
  if (!/^[a-z0-9][a-z0-9._-]*(\/[a-z0-9][a-z0-9._-]*){1,4}$/i.test(endpoint)) throw new FalError("bad-input", "Invalid Fal endpoint.");
  const deps = options.deps ?? {};
  const origin = (deps.queueUrl ?? QUEUE_URL).replace(/\/$/, "");
  const overall = combine(options.signal, options.timeoutMs ?? 5 * 60_000);
  const sleep = deps.sleep ?? sleepDefault;

  const submitted = (await call("POST", `${origin}/${endpoint}`, options.key, input, overall, deps)) as {
    request_id?: unknown;
    status_url?: unknown;
    response_url?: unknown;
    cancel_url?: unknown;
  } | null;
  const requestId = typeof submitted?.request_id === "string" ? submitted.request_id : "";
  if (!requestId) throw new FalError("bad-output", "Fal did not return a request id.");
  const statusUrl = assertQueueUrl(submitted?.status_url, origin);
  const responseUrl = assertQueueUrl(submitted?.response_url, origin);
  const cancelUrl = typeof submitted?.cancel_url === "string" ? submitted.cancel_url : null;

  let delay = deps.pollMs ?? 1_000;
  try {
    for (;;) {
      const status = (await call("GET", statusUrl, options.key, undefined, overall, deps)) as QueueStatus | null;
      if (status?.status === "COMPLETED") {
        if (status.error) {
          const failure = classifyFalFailure(422, { detail: String(status.error), error_type: status.error_type });
          throw failure.code === "bad-input" ? new FalError("failed", `Fal could not make this asset: ${String(status.error).slice(0, 200)}`) : failure;
        }
        break;
      }
      if (status?.status !== "IN_QUEUE" && status?.status !== "IN_PROGRESS") throw new FalError("bad-output", "Fal returned an unknown status.");
      await sleep(delay);
      delay = Math.min(5_000, Math.round(delay * 1.5));
      if (overall.aborted) throw abortError(overall);
    }
    const output = (await call("GET", responseUrl, options.key, undefined, overall, deps)) as T;
    if (!output || typeof output !== "object") throw new FalError("bad-output", "Fal returned an empty result.");
    return { requestId, output };
  } catch (error) {
    const fe = error instanceof FalError ? error : new FalError("failed", "The Fal request failed.");
    if ((fe.code === "timeout" || fe.code === "canceled") && cancelUrl) {
      // Best effort, outside the aborted signal: a request that never started isn't billed.
      try {
        const url = assertQueueUrl(cancelUrl, origin);
        await (deps.fetch ?? fetch)(url, { method: "PUT", headers: headers(options.key), signal: AbortSignal.timeout(5_000) });
      } catch {
        /* ignore */
      }
    }
    throw fe;
  }
}

/** Fal's CDN hosts. Downloads go nowhere else (no internal addresses, no key). */
const MEDIA_HOST = /(^|\.)(fal\.media|fal\.run|fal\.ai)$/i;

export function isFalMediaUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && MEDIA_HOST.test(url.hostname) && !url.username && !url.password;
  } catch {
    return false;
  }
}

/** Downloads an output file, refusing anything over `maxBytes`. */
export async function falDownload(
  raw: string,
  options: { maxBytes: number; signal?: AbortSignal; timeoutMs?: number; deps?: Pick<FalDeps, "fetch"> & { allowHost?: (url: string) => boolean } },
): Promise<{ bytes: Uint8Array; contentType: string }> {
  const allowed = options.deps?.allowHost ?? isFalMediaUrl;
  if (!allowed(raw)) throw new FalError("bad-output", "Fal returned a file on an unexpected host.");
  const f = options.deps?.fetch ?? fetch;
  const signal = combine(options.signal, options.timeoutMs ?? 120_000);
  let res: Response;
  try {
    res = await f(raw, { signal, redirect: "error" });
  } catch {
    if (signal.aborted) throw abortError(signal);
    throw new FalError("bad-output", "Could not download the generated file.");
  }
  if (!res.ok || !res.body) throw new FalError("bad-output", `Could not download the generated file (${res.status}).`);
  const declared = Number(res.headers.get("content-length") ?? "0");
  if (declared > options.maxBytes) throw new FalError("too-large", "The generated file is too large.");
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > options.maxBytes) {
      await reader.cancel().catch(() => {});
      throw new FalError("too-large", "The generated file is too large.");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { bytes, contentType: (res.headers.get("content-type") ?? "application/octet-stream").split(";")[0]!.trim() };
}
