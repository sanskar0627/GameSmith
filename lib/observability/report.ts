/**
 * Error reporting without an SDK: one structured log line per error, plus an
 * event sent to Sentry when SENTRY_DSN is set (inert otherwise).
 *
 * Deliberately sends only the error (type, message, stack) and where it
 * happened. Never request headers, cookies, bodies or user input: those can
 * hold session tokens or users' API keys.
 */
import { randomUUID } from "node:crypto";

export type ErrorContext = {
  /** Where: "request", "worker", ... */
  source: string;
  method?: string;
  /** Path only, query string stripped (it can carry tokens). */
  path?: string;
  tags?: Record<string, string | undefined>;
};

type Dsn = { endpoint: string; publicKey: string; raw: string };

/** https://<key>@<host>/<project> -> envelope endpoint. Undefined when unset or malformed. */
export function parseDsn(dsn: string | undefined): Dsn | undefined {
  if (!dsn?.trim()) return undefined;
  try {
    const url = new URL(dsn.trim());
    const project = url.pathname.replace(/^\/+|\/+$/g, "");
    if (!url.username || !/^\d+$/.test(project.split("/").at(-1) ?? "")) return undefined;
    const prefix = project.split("/").slice(0, -1).join("/");
    const projectId = project.split("/").at(-1);
    return {
      endpoint: `${url.protocol}//${url.host}/${prefix ? `${prefix}/` : ""}api/${projectId}/envelope/`,
      publicKey: url.username,
      raw: dsn.trim(),
    };
  } catch {
    return undefined;
  }
}

type Frame = { function?: string; filename?: string; lineno?: number; colno?: number; in_app?: boolean };

/** V8 stack -> Sentry frames (oldest call first). */
export function stackFrames(stack: string | undefined): Frame[] {
  if (!stack) return [];
  const frames: Frame[] = [];
  for (const line of stack.split("\n").slice(1, 51)) {
    const m = line.match(/^\s*at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?$/);
    if (!m) continue;
    const filename = m[2];
    frames.push({
      function: m[1] || "<anonymous>",
      filename,
      lineno: Number(m[3]),
      colno: Number(m[4]),
      in_app: !filename.includes("node_modules") && !filename.startsWith("node:"),
    });
  }
  return frames.reverse();
}

function describe(error: unknown): { type: string; message: string; stack?: string; digest?: string } {
  if (error instanceof Error) {
    const digest = "digest" in error ? String((error as { digest?: unknown }).digest) : undefined;
    return { type: error.name || "Error", message: error.message, stack: error.stack, digest };
  }
  return { type: "NonError", message: String(error) };
}

export function buildEvent(error: unknown, context: ErrorContext, env: NodeJS.ProcessEnv = process.env) {
  const e = describe(error);
  return {
    event_id: randomUUID().replace(/-/g, ""),
    timestamp: Date.now() / 1000,
    platform: "node",
    level: "error",
    logger: context.source,
    environment: env.SENTRY_ENVIRONMENT || env.NODE_ENV || "development",
    release: env.APP_VERSION || undefined,
    server_name: env.HOSTNAME || undefined,
    exception: { values: [{ type: e.type, value: e.message.slice(0, 2000), stacktrace: { frames: stackFrames(e.stack) } }] },
    request: context.path ? { method: context.method, url: context.path.split("?")[0] } : undefined,
    tags: { source: context.source, digest: e.digest, ...context.tags },
  };
}

export async function reportError(error: unknown, context: ErrorContext, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const event = buildEvent(error, context, env);
  console.error(
    JSON.stringify({
      level: "error",
      time: new Date().toISOString(),
      source: context.source,
      method: context.method,
      path: event.request?.url,
      type: event.exception.values[0].type,
      message: event.exception.values[0].value,
      digest: event.tags.digest,
      eventId: event.event_id,
    }),
  );

  const dsn = parseDsn(env.SENTRY_DSN);
  if (!dsn) return;
  const body = [
    JSON.stringify({ event_id: event.event_id, sent_at: new Date().toISOString(), dsn: dsn.raw }),
    JSON.stringify({ type: "event" }),
    JSON.stringify(event),
  ].join("\n");
  try {
    await fetch(dsn.endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/x-sentry-envelope",
        "x-sentry-auth": `Sentry sentry_version=7, sentry_key=${dsn.publicKey}, sentry_client=gamesmith/1.0`,
      },
      body,
      signal: AbortSignal.timeout(3_000),
    });
  } catch (sendError) {
    console.error(`[report] could not send to Sentry: ${sendError instanceof Error ? sendError.message : sendError}`);
  }
}
