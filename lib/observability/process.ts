import { reportError } from "@/lib/observability/report";

const INSTALLED = Symbol.for("gamesmith.processReporters");
const FRAMEWORK_DIGESTS = /^(NEXT_REDIRECT|NEXT_NOT_FOUND|NEXT_HTTP_ERROR_FALLBACK|DYNAMIC_SERVER_USAGE|BAILOUT_TO_CLIENT_SIDE_RENDERING)/;

export function isFrameworkSignal(reason: unknown): boolean {
  if (!reason || typeof reason !== "object") return false;
  if ((reason as { $$typeof?: unknown }).$$typeof === Symbol.for("react.postpone")) return true;
  const digest = (reason as { digest?: unknown }).digest;
  return typeof digest === "string" && FRAMEWORK_DIGESTS.test(digest);
}

export function installProcessReporters(source = "process"): boolean {
  const store = globalThis as { [INSTALLED]?: boolean };
  if (store[INSTALLED]) return false;
  store[INSTALLED] = true;
  process.on("unhandledRejection", (reason) => {
    if (isFrameworkSignal(reason)) return;
    void reportError(reason, { source, tags: { kind: "unhandledRejection" } });
  });
  process.on("uncaughtExceptionMonitor", (error, origin) => {
    if (isFrameworkSignal(error)) return;
    void reportError(error, { source, tags: { kind: origin } });
  });
  return true;
}
