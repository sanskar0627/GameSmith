import type { Instrumentation } from "next";

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { validateEnvironmentAtBoot } = await import("./lib/observability/boot");
    validateEnvironmentAtBoot();
    const { installProcessReporters } = await import("./lib/observability/process");
    installProcessReporters();
  }
}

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
