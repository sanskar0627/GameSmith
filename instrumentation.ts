import type { Instrumentation } from "next";

/** Runs once when a server instance starts. Node-only work is imported behind the runtime check. */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { validateEnvironmentAtBoot } = await import("./lib/observability/boot");
    validateEnvironmentAtBoot();
  }
}

/** Server errors (rendering, route handlers, server actions): one log line, plus Sentry when SENTRY_DSN is set. */
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { reportError } = await import("./lib/observability/report");
    await reportError(error, {
      source: "request",
      method: request.method,
      path: request.path,
      tags: { routeType: context.routeType, routePath: context.routePath },
    });
  }
};
