import type { Instrumentation } from "next";

/**
 * Runs once when a server instance starts.
 *
 * In production, validate the whole environment before taking traffic, so a
 * bad deploy fails at boot (container exits, healthcheck never goes green)
 * with the full list of problems, instead of failing on the first request.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NODE_ENV !== "production" || process.env.NEXT_PHASE === "phase-production-build") return;
  const { serverEnv } = await import("./lib/env");
  try {
    serverEnv();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}

/** Server errors (rendering, route handlers, server actions): one log line, plus Sentry when SENTRY_DSN is set. */
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { reportError } = await import("./lib/observability/report");
  await reportError(error, {
    source: "request",
    method: request.method,
    path: request.path,
    tags: { routeType: context.routeType, routePath: context.routePath },
  });
};
